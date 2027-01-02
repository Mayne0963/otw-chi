import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPrisma } from '@/lib/db';
import { canEmailCustomers, sendTransactionalEmail } from '@/lib/email/transactional';
import { asMayneMiles, expireCredits, sendExpiryNotices } from '@/lib/mayne-credits';
import { formatIndianaTime, renderEmail } from '@/lib/owner-notification';
import { runRouteInvoicing } from '@/lib/route-billing';
import { formatCents } from '@/lib/service-quote';
import { drainLeadNotifications } from '@/lib/lead-notification';
import { drainBookingAcknowledgements } from '@/lib/booking-acknowledgement-outbox';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(secret ? `Bearer ${secret}` : '');
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const leads = await drainLeadNotifications();
  // Both steps do nothing until credit expiration is switched on.
  const db = getPrisma();
  const notices = await sendExpiryNotices(db, async (toEmail, cents, expiresAt, idempotencyKey) => {
    if (!canEmailCustomers()) throw new Error('Customer email is not set up');
    await sendTransactionalEmail({ toEmail, idempotencyKey, subject: 'Your promotional Mayne Miles expire soon', ...renderEmail([
      ['Promotional balance', `${asMayneMiles(cents)} Mayne Miles (${formatCents(cents)})`], ['Available until', formatIndianaTime(expiresAt)],
      ['Purchased balance', 'Not affected'],
    ], 'Part of your OTW balance was promotional and has an end date.') });
  });
  const expired = await expireCredits(db);
  const routes = await runRouteInvoicing(db);
  return NextResponse.json({ inspected: await drainBookingAcknowledgements(), leads, notices, expired, routes });
}
