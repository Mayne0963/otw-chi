import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '@/lib/db';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import { roadSchema } from '@/lib/booking-route';

const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const day = 86400000;
const seriesInput = z.object({
  sourceRequestId: z.string().trim().min(1).max(100),
  idempotencyKey: z.uuid(),
  firstLocalTime: z.string().regex(dateTime),
  timeZone: z.string().trim().min(1).max(80),
  cadence: z.enum(['DAILY', 'WEEKLY', 'BIWEEKLY']),
  count: z.coerce.number().int().min(2).max(366),
});

export function recurringDates(firstLocalTime: string, timeZone: string, intervalDays: number, count: number) {
  const first = new Date(firstLocalTime + ':00Z');
  if (!dateTime.test(firstLocalTime) || !Number.isFinite(first.getTime()) ||
      first.toISOString().slice(0, 16) !== firstLocalTime) return null;
  try {
    const wallClock = new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23',
    });
    const local = (instant: Date) => wallClock.format(instant).replace(' ', 'T');
    const dates: Date[] = [];
    for (let index = 0; index < count; index++) {
      const wall = first.getTime() + intervalDays * index * day;
      const intended = new Date(wall).toISOString().slice(0, 16);
      const candidates = [wall - day, wall, wall + day].map((sample) => {
        const displayed = Date.parse(local(new Date(sample)) + ':00Z');
        return new Date(wall - (displayed - sample));
      }).filter((candidate) => local(candidate) === intended)
        .map((candidate) => candidate.getTime());
      if (!candidates.length) return null;
      dates.push(new Date(Math.min(...candidates)));
    }
    return dates;
  } catch {
    return null;
  }
}

export async function createRecurringBookingSeries(userId: string, values: unknown) {
  const parsed = seriesInput.safeParse(values);
  if (!parsed.success) return 'invalid';
  const { sourceRequestId, idempotencyKey, firstLocalTime, timeZone, cadence, count } = parsed.data;
  const intervalDays = { DAILY: 1, WEEKLY: 7, BIWEEKLY: 14 }[cadence];
  const db = getPrisma();
  const key = { userId_idempotencyKey: { userId, idempotencyKey } };
  const prior = await db.recurringBookingSeries.findUnique({ where: key, include: { _count: { select: { occurrences: true } } } });
  if (prior) return prior.sourceRequestId === sourceRequestId && prior.firstLocalTime === firstLocalTime &&
    prior.timeZone === timeZone && prior.intervalDays === intervalDays && prior._count.occurrences === count
    ? 'saved' : 'conflict';
  const dates = recurringDates(firstLocalTime, timeZone, intervalDays, count);
  if (!dates || dates[0].getTime() <= Date.now()) return 'invalid';

  const source = await db.deliveryRequest.findFirst({
    where: { id: sourceRequestId, userId, isScheduled: true, status: { notIn: ['DRAFT', 'CANCELED'] },
      serviceType: { not: 'RIDE' }, otwTrueBenefitType: null },
    select: { serviceType: true, quoteBreakdown: true },
  });
  if (!source) return 'unavailable';
  const snapshot = source.quoteBreakdown as { road?: unknown } | null;
  const road = roadSchema.safeParse(snapshot?.road);
  if (!road.success) return 'unavailable';
  try {
    await db.recurringBookingSeries.create({ data: {
      userId, sourceRequestId, idempotencyKey, firstLocalTime, timeZone, intervalDays, serviceType: source.serviceType,
      addresses: road.data.stops.map(({ address }) => address),
      occurrences: { createMany: { data: dates.map((scheduledAt) => ({ scheduledAt })) } },
    } });
  } catch (error) {
    if (prismaTransactionErrorCode(error) !== 'P2002') throw error;
    const existing = await db.recurringBookingSeries.findUnique({
      where: key, include: { _count: { select: { occurrences: true } } },
    });
    return existing?.sourceRequestId === sourceRequestId && existing.firstLocalTime === firstLocalTime &&
      existing.timeZone === timeZone && existing.intervalDays === intervalDays && existing._count.occurrences === count
      ? 'saved' : 'conflict';
  }
  return 'saved';
}

export async function cancelRecurringBookingSeries(userId: string, id: string) {
  const update = await getPrisma().recurringBookingSeries.updateMany({
    where: { id, userId, canceledAt: null }, data: { canceledAt: new Date() },
  });
  return update.count ? 'canceled' : 'unavailable';
}

export async function claimRecurringBookingOccurrence(tx: Prisma.TransactionClient, input: {
  id: string; userId: string; scheduledAt: Date | null; serviceType: string; addresses: string[];
}) {
  const [locked] = await tx.$queryRaw<{ seriesId: string }[]>`
    SELECT s.id AS "seriesId" FROM "RecurringBookingSeries" s
    JOIN "RecurringBookingOccurrence" o ON o."seriesId" = s.id
    WHERE o.id = ${input.id} AND s."userId" = ${input.userId}
    FOR UPDATE OF s
  `;
  if (!locked) return false;
  const occurrence = await tx.recurringBookingOccurrence.findUnique({
    where: { id: input.id }, include: { series: true },
  });
  return Boolean(occurrence && !occurrence.series.canceledAt && !occurrence.deliveryRequestId &&
    occurrence.scheduledAt.getTime() > Date.now() && occurrence.scheduledAt.getTime() === input.scheduledAt?.getTime() &&
    occurrence.series.serviceType === input.serviceType &&
    JSON.stringify(occurrence.series.addresses) === JSON.stringify(input.addresses));
}
