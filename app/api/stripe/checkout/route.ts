import {
  isMembershipCheckoutCustomer,
  stagingMembershipCheckoutAvailable,
} from '@/lib/staging-membership';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { membershipSalesActive } from '@/lib/otw-config';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { resolveCheckoutPlan } from '@/lib/membership-checkout';
import {
  MembershipCheckoutConflict,
  startMembershipCheckout,
} from '@/lib/start-membership-checkout';
import { extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';

export const runtime = 'nodejs';

const checkoutSchema = z
  .object({
    planId: z.string().min(1).optional(),
    priceId: z.string().min(1).optional(),
    plan: z.enum(['basic', 'plus', 'pro', 'elite', 'black']).optional(),
  })
  .strict();

export async function POST(req: Request) {
  if (!membershipSalesActive() || !stagingMembershipCheckoutAvailable()) {
    return NextResponse.json(
      { error: 'Service activation pending. No payment or operational booking is available.' },
      { status: 503 },
    );
  }
  try {
    const sessionData = await getNeonSession();
    const neonAuthUserId = extractNeonAuthUserId(sessionData);
    if (!neonAuthUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!process.env.STRIPE_SECRET_KEY) {
      return NextResponse.json({ error: 'Stripe is not configured' }, { status: 503 });
    }

    const body = await req.json().catch(() => null);
    const parsed = checkoutSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const dbUser = await resolveSessionUser(sessionData);
    if (!dbUser || !isMembershipCheckoutCustomer(dbUser.email)) {
      return NextResponse.json({ error: 'Account verification required' }, { status: 403 });
    }
    const selection = await resolveCheckoutPlan(parsed.data);
    if (!selection) {
      return NextResponse.json(
        {
          error: 'Plan or price unavailable. Refresh pricing before checkout.',
          code: 'CHECKOUT_PRICE_INVALID',
        },
        { status: 400 },
      );
    }
    const url = await startMembershipCheckout(dbUser, selection);
    return NextResponse.json({ url });
  } catch (error) {
    if (error instanceof MembershipCheckoutConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error('Membership checkout could not start');
    return NextResponse.json(
      { error: 'Checkout could not be started. Please try again.' },
      { status: 500 },
    );
  }
}
