import { isMembershipCheckoutCustomer, stagingMembershipCheckoutAvailable } from '@/lib/staging-membership';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { getPrisma } from '@/lib/db';
import { billingOrigin, resolveCheckoutPlan } from '@/lib/membership-checkout';
import { getStripe } from '@/lib/stripe';
import { extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';

export const runtime = 'nodejs';

const checkoutSchema = z
  .object({
    planId: z.string().min(1).optional(),
    priceId: z.string().min(1).optional(),
    plan: z.enum(['basic', 'plus', 'pro', 'elite', 'black']).optional(),
  })
  .strict();

function isStripeInvalidRequestError(error: unknown): boolean {
  const maybeStripeError = error as { type?: string } | undefined;
  return maybeStripeError?.type === 'StripeInvalidRequestError';
}

export async function POST(req: Request) {
  if (process.env.OTW_MEMBERSHIP_SALES_ACTIVE !== 'true' || !stagingMembershipCheckoutAvailable()) {
    return NextResponse.json({ error: 'Service activation pending. No payment or operational booking is available.' }, { status: 503 });
  }
  try {
    const sessionData = await getNeonSession();
    const neonAuthUserId = extractNeonAuthUserId(sessionData);
    if (!neonAuthUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!process.env.STRIPE_SECRET_KEY) {
      return NextResponse.json(
        { error: 'Stripe is not configured' },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = checkoutSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const prisma = getPrisma();
    const dbUser = await resolveSessionUser(sessionData);
    if (!dbUser || !isMembershipCheckoutCustomer(dbUser.email)) {
      return NextResponse.json({ error: 'Account verification required' }, { status: 403 });
    }
    const selection = await resolveCheckoutPlan(parsed.data);
    if (!selection) {
      return NextResponse.json(
        { error: 'Plan or price unavailable. Refresh pricing before checkout.', code: 'CHECKOUT_PRICE_INVALID' },
        { status: 400 },
      );
    }
    const { id: resolvedPlanId, code: plan, name: planName, priceId: resolvedPriceId } = selection;
    const appUrl = billingOrigin();
    const stripe = getStripe();
    const membership = await prisma.membershipSubscription.findUnique({ where: { userId: dbUser.id } });
    let stripeCustomerId = membership?.stripeCustomerId;

    if (!stripeCustomerId) {
      if (!dbUser.email) {
        return NextResponse.json({ error: 'Missing user email' }, { status: 400 });
      }
      const customer = await stripe.customers.create({
        email: dbUser.email,
        metadata: {
          userId: dbUser.id,
          neonAuthUserId: dbUser.neonAuthId,
        },
      });
      stripeCustomerId = customer.id;
      
      // Only the payment webhook may grant or change the selected plan.
      await prisma.membershipSubscription.upsert({
        where: { userId: dbUser.id },
        update: { stripeCustomerId },
        create: { userId: dbUser.id, stripeCustomerId, status: 'INACTIVE' },
      });
    }

    let checkoutSession;
    try {
      checkoutSession = await stripe.checkout.sessions.create({
        customer: stripeCustomerId,
        mode: 'subscription',
        payment_method_types: ['card'],
        // Let Stripe skip card entry when 100% discounts reduce checkout due to $0.
        payment_method_collection: 'if_required',
        allow_promotion_codes: true,
        line_items: [
          {
            price: resolvedPriceId,
            quantity: 1,
          },
        ],
        metadata: {
          neonAuthUserId,
          userId: dbUser.id,
          planId: resolvedPlanId ?? '',
          planCode: plan,
          planName,
          priceId: resolvedPriceId,
        },
        subscription_data: {
          metadata: {
            userId: dbUser.id,
            neonAuthUserId,
            planCode: plan,
            planName,
          },
        },
        success_url: `${appUrl}/membership/manage?success=1&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}/membership/manage?canceled=1`,
      });
    } catch (error) {
      console.error('[STRIPE_CHECKOUT_CREATE_SESSION]', error);
      const maybeStripeError = error as { type?: string; message?: string; code?: string };
      const isInvalidRequest = isStripeInvalidRequestError(error);
      const message = maybeStripeError?.message || 'Failed to create checkout session';
      return NextResponse.json(
        {
          error: isInvalidRequest
            ? 'Checkout could not be started for this plan. Please contact support.'
            : message,
          code: isInvalidRequest ? maybeStripeError?.code || 'STRIPE_INVALID_REQUEST' : 'STRIPE_CHECKOUT_FAILED',
        },
        { status: isInvalidRequest ? 400 : 500 }
      );
    }

    return NextResponse.json({ url: checkoutSession.url });
  } catch (error) {
    console.error('[STRIPE_CHECKOUT]', error);
    const message = error instanceof Error ? error.message : 'Internal Error';
    return NextResponse.json(
      { error: process.env.NODE_ENV === 'production' ? 'Internal Error' : message },
      { status: 500 }
    );
  }
}
