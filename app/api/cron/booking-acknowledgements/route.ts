import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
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
  return NextResponse.json({ inspected: await drainBookingAcknowledgements(), leads });
}
