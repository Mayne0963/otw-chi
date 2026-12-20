import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { DriverTier, Prisma } from '@prisma/client';
import { lockDriverProfile } from '@/lib/driver-assignment';

interface DriverPerformanceMetrics {
  avgRatingRolling: number;
  onTimeRateRolling: number; // 0.0 to 1.0
  completedJobs: number;
  cancelRateRolling: number; // 0.0 to 1.0
  flagsCount: number;
}

const TIER_CONFIG = {
  [DriverTier.PROBATION]: {
    hourlyRateCents: 1600, // $16.00
    bonusEnabled: false,
    bonus5StarCents: 0,
  },
  [DriverTier.STANDARD]: {
    hourlyRateCents: 1800, // $18.00
    bonusEnabled: true,
    bonus5StarCents: 500, // $5.00
  },
  [DriverTier.ELITE]: {
    hourlyRateCents: 2100, // $21.00
    bonusEnabled: true,
    bonus5StarCents: 800, // $8.00
  },
  [DriverTier.CONCIERGE]: {
    hourlyRateCents: 2500, // $25.00
    bonusEnabled: true,
    bonus5StarCents: 1000, // $10.00
  },
};

function toNumber(value: unknown, fallback: number) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function normalizeRate(value: unknown) {
  const raw = toNumber(value, 0);
  const asFraction = raw > 1 ? raw / 100 : raw;
  return Math.max(0, Math.min(1, asFraction));
}

function getMetrics(rawMetrics: unknown): DriverPerformanceMetrics {
  const m = (rawMetrics ?? {}) as Record<string, unknown>;
  return {
    avgRatingRolling: toNumber(m.avgRatingRolling, 0),
    onTimeRateRolling: normalizeRate(m.onTimeRateRolling),
    completedJobs: Math.max(0, Math.floor(toNumber(m.completedJobs, 0))),
    cancelRateRolling: normalizeRate(m.cancelRateRolling),
    flagsCount: Math.max(0, Math.floor(toNumber(m.flagsCount, 0))),
  };
}

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return new NextResponse('Cron secret not configured', { status: 500 });
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${cronSecret}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  try {
    const drivers = await prisma.driverProfile.findMany({ select: { id: true } });
    let updated = 0;

    // Keep each transaction short and bound concurrent database connections.
    const concurrency = 5;
    for (let i = 0; i < drivers.length; i += concurrency) {
      const changes = await Promise.all(drivers.slice(i, i + concurrency).map(({ id }) =>
        prisma.$transaction(async (tx) => {
          if (!(await lockDriverProfile(tx, id))) return false;
          const driver = await tx.driverProfile.findUniqueOrThrow({
            where: { id }, select: { tierLevel: true, performanceMetrics: true },
          });
          const metrics = getMetrics(driver.performanceMetrics);

          const ratingScore = Math.max(0, Math.min(1, metrics.avgRatingRolling / 5));
          const onTimeScore = metrics.onTimeRateRolling;
          const completionQuality = Math.max(0, Math.min(1,
            1 - metrics.cancelRateRolling - Math.min(1, metrics.flagsCount / 10),
          ));
          const score = (ratingScore * 0.5 + onTimeScore * 0.3 + completionQuality * 0.2) * 100;

          let tierLevel = driver.tierLevel;
          if (tierLevel !== DriverTier.CONCIERGE) {
            if (metrics.completedJobs >= 150 && metrics.avgRatingRolling >= 4.9 && onTimeScore >= 0.95) {
              tierLevel = DriverTier.ELITE;
            } else if (metrics.completedJobs >= 50 && metrics.avgRatingRolling >= 4.8 && onTimeScore >= 0.9) {
              tierLevel = DriverTier.STANDARD;
            } else {
              tierLevel = DriverTier.PROBATION;
            }
          }

          const previous = driver.performanceMetrics;
          const preservedMetrics = previous && typeof previous === 'object' && !Array.isArray(previous)
            ? previous : {};
          await tx.driverProfile.update({
            where: { id },
            data: {
              tierLevel,
              ...TIER_CONFIG[tierLevel],
              performanceMetrics: {
                ...preservedMetrics,
                ...metrics,
                performanceScore: score,
                lastEvaluatedAt: new Date().toISOString(),
              },
            },
          });
          return true;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }),
      ));
      updated += changes.filter(Boolean).length;
    }

    return NextResponse.json({
      success: true,
      processed: drivers.length,
      updated,
    });

  } catch (error) {
    console.error('Driver Tier Cron Failed:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
