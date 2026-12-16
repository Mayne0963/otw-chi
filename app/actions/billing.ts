'use server';

import { isMembershipCheckoutCustomer, stagingMembershipCheckoutAvailable } from '@/lib/staging-membership';

import {
  extractNeonAuthUserId,
  getNeonSession,
} from '@/lib/auth/server';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { getPrisma } from '@/lib/db';
import { billingOrigin, resolveCheckoutPlan } from '@/lib/membership-checkout';
import { getStripe } from '@/lib/stripe';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';

const DEFAULT_PORTAL_RETURN_PATH = '/membership/manage';

async function resolveSafeReturnPathFromRequestHeaders(
  fallback: string = DEFAULT_PORTAL_RETURN_PATH
): Promise<string> {
  const headerList = await headers();
  const referer = headerList.get('referer');
  if (!referer) return fallback;

  const appUrl = billingOrigin();

  try {
    const appOrigin = new URL(appUrl).origin;
    const refererUrl = new URL(referer);

    if (refererUrl.origin !== appOrigin) {
      return fallback;
    }

    const returnPath = `${refererUrl.pathname}${refererUrl.search}${refererUrl.hash}`;
    return returnPath || fallback;
  } catch {
    return fallback;
  }
}

export async function createCheckoutSession(planCode: 'BASIC' | 'PLUS' | 'PRO' | 'ELITE' | 'BLACK') {
  if (process.env.OTW_MEMBERSHIP_SALES_ACTIVE !== 'true' || !stagingMembershipCheckoutAvailable()) throw new Error('Membership sales are not active.');
  const neonSession = await getNeonSession();
  const userId = extractNeonAuthUserId(neonSession);
  
  if (!userId) {
    throw new Error('Unauthorized');
  }

  const prisma = getPrisma();
  
  const user = await resolveSessionUser(neonSession);
  if (!user || !isMembershipCheckoutCustomer(user.email)) throw new Error('Account verification required');
  const selection = await resolveCheckoutPlan({ plan: planCode.toLowerCase() });
  if (!selection) throw new Error('Plan or price unavailable');
  const { priceId } = selection;
  const appUrl = billingOrigin();
  const membership = await prisma.membershipSubscription.findUnique({ where: { userId: user.id } });

  // Get or create Stripe Customer
  let stripeCustomerId = membership?.stripeCustomerId;

  if (!stripeCustomerId) {
    const stripe = getStripe();
    const customer = await stripe.customers.create({
      email: user.email,
      name: user.name ?? undefined,
      metadata: {
        userId: user.id,
        neonAuthId: userId,
      },
    });
    stripeCustomerId = customer.id;

    // Save customer ID immediately to prevent duplicates
    if (membership) {
        await prisma.membershipSubscription.update({
            where: { id: membership.id },
            data: { stripeCustomerId },
        });
    } else {
        // Membership records are created via webhook; checkout uses the customer ID directly.
    }
  }

  // Create Checkout Session
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    customer: stripeCustomerId,
    mode: 'subscription',
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    ...(user.role === 'ADMIN'
      ? {
          allow_promotion_codes: true,
          payment_method_collection: 'if_required',
        }
      : {}),
    success_url: `${appUrl}/membership/manage?success=1`,
    cancel_url: `${appUrl}/membership?canceled=1`,
    client_reference_id: user.id,
    metadata: {
      userId: user.id,
      neonAuthId: userId,
      planCode,
    },
    subscription_data: {
      metadata: {
        userId: user.id,
        neonAuthId: userId,
      },
    },
  });

  if (!session.url) {
    throw new Error('Failed to create checkout session');
  }

  redirect(session.url);
}

export async function createCustomerPortal() {
  const returnPath = await resolveSafeReturnPathFromRequestHeaders();
  const neonSession = await getNeonSession();
  const userId = extractNeonAuthUserId(neonSession);

  if (!userId) {
    redirect(`/sign-in?redirect_url=${encodeURIComponent(returnPath)}`);
  }

  const prisma = getPrisma();
  const user = await prisma.user.findUnique({
    where: { neonAuthId: userId },
    include: { membership: true },
  });

  if (!user) {
    throw new Error('User not found');
  }

  const stripe = getStripe();
  let stripeCustomerId = user.membership?.stripeCustomerId;

  if (!stripeCustomerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      name: user.name ?? undefined,
      metadata: {
        userId: user.id,
        neonAuthId: userId,
      },
    });

    stripeCustomerId = customer.id;

    await prisma.membershipSubscription.upsert({
      where: { userId: user.id },
      update: {
        stripeCustomerId,
      },
      create: {
        userId: user.id,
        stripeCustomerId,
        status: 'INACTIVE',
      },
    });
  }

  const appUrl = billingOrigin();

  const session = await stripe.billingPortal.sessions.create({
    customer: stripeCustomerId,
    return_url: `${appUrl}${returnPath}`,
  });

  redirect(session.url);
}
