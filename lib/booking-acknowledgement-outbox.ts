import 'server-only';
import type { DeliveryRequest, Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '@/lib/db';
import { afterResponse } from '@/lib/after-response';
import { notifyOwnerOfBooking } from '@/lib/booking-status-email';
import { buildDeliveryRequestAcknowledgementPreview } from '@/lib/customer-acknowledgements';
import {
  canEmailCustomers, getDefaultFromEmail, getDefaultFromName, sendTransactionalEmail, TransactionalEmailError,
} from '@/lib/email/transactional';

const payloadSchema = z.object({
  toEmail: z.string().email(),
  from: z.string().min(1),
  subject: z.string(),
  html: z.string(),
  text: z.string(),
});
const maxAttempts = 5;
// Resend retains idempotency keys for 24 hours. Leave time for in-flight requests.
const retryWindowMs = 23 * 60 * 60 * 1000;

function enabled() {
  return process.env.OTW_SYNTHETIC_STAGING !== 'true' && canEmailCustomers();
}

export async function queueBookingAcknowledgement(tx: Prisma.TransactionClient, request: DeliveryRequest) {
  if (!enabled()) return;
  const customer = await tx.user.findUnique({ where: { id: request.userId }, select: { email: true, name: true } });
  const recipient = z.string().email().safeParse(customer?.email);
  if (!recipient.success) return;

  const message = buildDeliveryRequestAcknowledgementPreview({
    requestId: request.id, customerName: customer?.name, serviceType: request.serviceType,
    pickupAddress: request.pickupAddress, dropoffAddress: request.dropoffAddress,
    scheduledFor: request.scheduledFor, notes: request.notes,
  });
  await tx.bookingAcknowledgement.create({
    data: { requestId: request.id, payload: {
      ...message, toEmail: recipient.data, from: `${getDefaultFromName()} <${getDefaultFromEmail()}>`,
    } },
  });
}

export async function deliverBookingAcknowledgement(requestId: string, now = new Date()) {
  if (!enabled()) return;
  const prisma = getPrisma();
  const job = await prisma.bookingAcknowledgement.findFirst({
    where: { requestId, status: { in: ['PENDING', 'SENDING'] }, availableAt: { lte: now } },
  });
  if (!job) return;

  const claim = { requestId, attempts: job.attempts, status: job.status, availableAt: { lte: now } };
  const message = payloadSchema.safeParse(job.payload);
  if (!message.success || job.attempts >= maxAttempts ||
      (job.firstAttemptAt && now.getTime() - job.firstAttemptAt.getTime() >= retryWindowMs)) {
    await prisma.bookingAcknowledgement.updateMany({
      where: claim, data: { status: 'REVIEW', lastError: message.success ? 'retry_window_closed' : 'invalid_payload', payload: {} },
    });
    return;
  }

  const lease = await prisma.bookingAcknowledgement.updateMany({
    where: claim,
    data: {
      attempts: { increment: 1 }, status: 'SENDING',
      firstAttemptAt: job.firstAttemptAt ?? now,
      availableAt: new Date(now.getTime() + 60000),
    },
  });
  if (lease.count !== 1) return;

  const leased = { requestId, attempts: job.attempts + 1, status: 'SENDING' };
  let providerMessageId: string | null;
  try {
    providerMessageId = await sendTransactionalEmail({
      ...message.data, idempotencyKey: `booking-acknowledgement/${requestId}`,
    });
  } catch (error) {
    const http = error instanceof TransactionalEmailError ? error.status : null;
    const retryable = http === null || http === 429 || http >= 500;
    const review = !retryable || leased.attempts >= maxAttempts;
    await prisma.bookingAcknowledgement.updateMany({
      where: leased,
      data: {
        status: review ? 'REVIEW' : 'PENDING',
        availableAt: new Date(now.getTime() + 60000 * 2 ** job.attempts),
        lastError: http === null ? 'transport_error' : `provider_${http}`,
        ...(review ? { payload: {} } : {}),
      },
    });
    return;
  }
  await prisma.bookingAcknowledgement.updateMany({
    where: leased, data: { status: 'SENT', sentAt: new Date(), providerMessageId, lastError: null, payload: {} },
  });
}

/** Call once after a new booking commits. */
export async function tryBookingAcknowledgement(requestId: string) {
  if (process.env.OTW_SYNTHETIC_STAGING !== 'true') await afterResponse(() => notifyOwnerOfBooking(requestId));
  await attemptAcknowledgement(requestId);
}

async function attemptAcknowledgement(requestId: string) {
  try {
    await deliverBookingAcknowledgement(requestId);
  } catch {
    console.warn('Booking acknowledgement deferred', requestId);
  }
}

export async function drainBookingAcknowledgements() {
  if (!enabled()) return 0;
  const jobs = await getPrisma().bookingAcknowledgement.findMany({
    where: { status: { in: ['PENDING', 'SENDING'] }, availableAt: { lte: new Date() } },
    orderBy: { availableAt: 'asc' }, take: 20, select: { requestId: true },
  });
  for (let start = 0; start < jobs.length; start += 5) {
    await Promise.all(jobs.slice(start, start + 5).map(({ requestId }) => attemptAcknowledgement(requestId)));
  }
  return jobs.length;
}
