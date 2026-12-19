import type { Prisma } from '@prisma/client';
import { prismaTransactionErrorCode } from './prisma-transaction-error';

export class ScheduledCapacityError extends Error {
  constructor(public readonly status: 409 | 503) {
    super(status === 409
      ? 'This scheduled window is full. Choose another time.'
      : 'Scheduled booking availability could not be confirmed. Please try again.');
  }
}

type ScheduledWindow = {
  scheduledFor: Date | null;
  dispatchAt?: Date | null;
  scheduleWindowMinutes?: number;
  estimatedMinutes?: number | null;
};

export async function assertScheduledBookingCapacity(
  tx: Prisma.TransactionClient,
  window: ScheduledWindow,
  replay?: { userId: string; idempotencyKey: string },
) {
  const configured = process.env.OTW_SCHEDULED_CONCURRENT_CAPACITY?.trim();
  const requireRoster = process.env.OTW_SCHEDULED_ROSTER_CAPACITY_REQUIRED === 'true';
  if ((!configured && !requireRoster) || !window.scheduledFor) return;

  const configuredLimit = configured ? Number(configured) : null;
  if (configured && (!/^\d+$/.test(configured) || !Number.isSafeInteger(configuredLimit))) {
    throw new ScheduledCapacityError(503);
  }
  if (configuredLimit === 0) throw new ScheduledCapacityError(409);

  const start = (window.dispatchAt ?? window.scheduledFor).toISOString().slice(0, -1);
  const minutes = Math.max(1, window.scheduleWindowMinutes ?? 30, window.estimatedMinutes ?? 0);
  const end = new Date(window.scheduledFor.getTime() + minutes * 60_000).toISOString().slice(0, -1);
  // Physically update the shared row. In a serializable transaction, a stale
  // snapshot must retry instead of counting bookings before a competing commit.
  try {
    await tx.scheduledBookingCapacity.update({ where: { id: 1 }, data: { revision: { increment: 1 } } });
  } catch (error) {
    if (prismaTransactionErrorCode(error) === 'P2025') throw new ScheduledCapacityError(503);
    throw error;
  }

  const [usage] = await tx.$queryRaw<{ peak: bigint; overlapping: bigint }[]>`
    WITH windows AS (
      SELECT COALESCE("dispatchAt", "scheduledFor") AS starts,
             "scheduledFor" + GREATEST(1, "scheduleWindowMinutes", COALESCE("estimatedMinutes", 0)) * interval '1 minute' AS ends
      FROM "DeliveryRequest"
      WHERE "isScheduled" AND "scheduledFor" IS NOT NULL
        AND status IN ('REQUESTED', 'ASSIGNED', 'PICKED_UP', 'EN_ROUTE')
        AND (${replay?.userId ?? null}::text IS NULL OR "userId" <> ${replay?.userId ?? null}::text
             OR "idempotencyKey" IS DISTINCT FROM ${replay?.idempotencyKey ?? null}::text)
    ), intersections AS (
      SELECT GREATEST(starts, ${start}::timestamp) AS starts, LEAST(ends, ${end}::timestamp) AS ends
      FROM windows WHERE starts < ${end}::timestamp AND ends > ${start}::timestamp AND starts < ends
    ), events AS (
      SELECT starts AS instant, 1 AS delta FROM intersections
      UNION ALL
      SELECT ends AS instant, -1 AS delta FROM intersections
    ), usage AS (
      SELECT SUM(SUM(delta)) OVER (ORDER BY instant) AS active
      FROM events GROUP BY instant
    )
    SELECT COALESCE(MAX(active), 0)::bigint AS peak,
           (SELECT COUNT(*) FROM intersections) AS overlapping
    FROM usage
  `;
  if (configuredLimit !== null && usage.peak >= BigInt(configuredLimit)) {
    throw new ScheduledCapacityError(409);
  }

  if (requireRoster) {
    const [roster] = await tx.$queryRaw<{ available: bigint }[]>`
      SELECT COUNT(*) AS available
      FROM (
        SELECT "driverId"
        FROM "DriverAvailabilityWindow"
        WHERE "withdrawnAt" IS NULL AND "startsAt" < ${end}::timestamp AND "endsAt" > ${start}::timestamp
        GROUP BY "driverId"
        HAVING range_agg(tsrange("startsAt", "endsAt", '[)')) @> tsrange(${start}::timestamp, ${end}::timestamp, '[)')
      ) AS eligible_drivers
    `;
    // A new booking needs one driver throughout. Staggered bookings could
    // each occupy a different driver even when their peak concurrency is one.
    if (usage.overlapping >= roster.available) throw new ScheduledCapacityError(409);
  }
}
