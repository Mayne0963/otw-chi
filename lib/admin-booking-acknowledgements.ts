import 'server-only';

import type { Prisma } from '@prisma/client';
import { getPrisma } from '@/lib/db';

const acknowledgementSelect = {
  requestId: true,
  status: true,
  attempts: true,
  availableAt: true,
  sentAt: true,
  providerMessageId: true,
  lastError: true,
} as const satisfies Prisma.BookingAcknowledgementSelect;

export function acknowledgementStatusLabel(status: string) {
  switch (status) {
    case 'PENDING': return 'Queued';
    case 'SENDING': return 'Sending';
    case 'SENT': return 'Accepted by email provider';
    case 'REVIEW': return 'Needs review';
    default: return 'Unknown status';
  }
}

export async function getAdminBookingAcknowledgement(requestId: string) {
  try {
    const job = await getPrisma().bookingAcknowledgement.findUnique({
      where: { requestId }, select: acknowledgementSelect,
    });
    return { available: true as const, job };
  } catch {
    console.warn('Booking acknowledgement status unavailable');
    return { available: false as const };
  }
}

export async function getBookingAcknowledgementAlerts(now = new Date()) {
  try {
    const db = getPrisma();
    const review: Prisma.BookingAcknowledgementWhereInput = { status: 'REVIEW' };
    const due: Prisma.BookingAcknowledgementWhereInput = {
      status: { in: ['PENDING', 'SENDING'] }, availableAt: { lte: now },
    };
    const [reviewCount, dueCount, reviewRows, dueRows] = await db.$transaction([
      db.bookingAcknowledgement.count({ where: review }),
      db.bookingAcknowledgement.count({ where: due }),
      db.bookingAcknowledgement.findMany({
        where: review, select: acknowledgementSelect, take: 8,
        orderBy: [{ availableAt: 'asc' }, { requestId: 'asc' }],
      }),
      db.bookingAcknowledgement.findMany({
        where: due, select: acknowledgementSelect, take: 8,
        orderBy: [{ availableAt: 'asc' }, { requestId: 'asc' }],
      }),
    ], { isolationLevel: 'RepeatableRead' });
    return { available: true as const, reviewCount, dueCount, jobs: [...reviewRows, ...dueRows].slice(0, 8) };
  } catch {
    console.warn('Booking acknowledgement alerts unavailable');
    return { available: false as const };
  }
}
