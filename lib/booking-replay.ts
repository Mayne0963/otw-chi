import { assertScheduledBookingCapacity } from './scheduled-booking-capacity';
import { queueBookingAcknowledgement } from './booking-acknowledgement-outbox';
import { createHash } from 'node:crypto';
import type { DeliveryRequest, Prisma } from '@prisma/client';
import { getPrisma } from './db';

export class BookingConflict extends Error {
  constructor() {
    super(
      'This booking was already submitted with different details. Review your requests before starting another.',
    );
  }
}

export function bookingAttempt(source: 'order' | 'form' | 'recurring', id: string, details: unknown) {
  return {
    idempotencyKey: source + ':' + id,
    fingerprint: createHash('sha256').update(JSON.stringify(details)).digest('hex'),
  };
}

export function checkBooking(existing: DeliveryRequest, fingerprint?: string) {
  const snapshot = existing.quoteBreakdown;
  if (
    fingerprint &&
    (!snapshot ||
      typeof snapshot !== 'object' ||
      Array.isArray(snapshot) ||
      snapshot.bookingFingerprint !== fingerprint)
  )
    throw new BookingConflict();
  return { request: existing, replayed: true };
}

export async function findBooking(userId: string, attempt: ReturnType<typeof bookingAttempt>) {
  const existing = await getPrisma().deliveryRequest.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: attempt.idempotencyKey } },
  });
  return existing ? checkBooking(existing, attempt.fingerprint) : null;
}

export async function createFeeBooking(
  attempt: ReturnType<typeof bookingAttempt>,
  data: Omit<Prisma.DeliveryRequestUncheckedCreateInput, 'quoteBreakdown'> & {
    quoteBreakdown: Prisma.InputJsonObject;
  },
) {
  try {
    const request = await getPrisma().$transaction(async (tx) => {
      if (data.isScheduled && data.scheduledFor) {
        await assertScheduledBookingCapacity(tx, {
          scheduledFor: new Date(data.scheduledFor), dispatchAt: data.dispatchAt ? new Date(data.dispatchAt) : null,
          scheduleWindowMinutes: data.scheduleWindowMinutes, estimatedMinutes: data.estimatedMinutes,
        }, { userId: data.userId, idempotencyKey: attempt.idempotencyKey });
      }
      const created = await tx.deliveryRequest.create({
        data: {
          ...data,
          idempotencyKey: attempt.idempotencyKey,
          quoteBreakdown: { ...data.quoteBreakdown, bookingFingerprint: attempt.fingerprint },
        },
      });
      await queueBookingAcknowledgement(tx, created);
      return created;
    });
    return { request, replayed: false };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      const existing = await findBooking(data.userId, attempt);
      if (existing) return existing;
    }
    throw error;
  }
}
