'use server';

import { isMembershipCheckoutCustomer, stagingMembershipCheckoutAvailable } from '@/lib/staging-membership';

import {
  extractNeonAuthUserId,
  getNeonSession,
} from '@/lib/auth/server';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { getPrisma } from '@/lib/db';
import { membershipSalesActive } from '@/lib/otw-config';
import { billingOrigin, resolveCheckoutPlan } from '@/lib/membership-checkout';
import { getMembershipCustomer, startMembershipCheckout } from '@/lib/start-membership-checkout';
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
  if (!membershipSalesActive() || !stagingMembershipCheckoutAvailable()) throw new Error('Membership sales are not active.');
  const neonSession = await getNeonSession();
  const userId = extractNeonAuthUserId(neonSession);
  
  if (!userId) {
    throw new Error('Unauthorized');
  }

  const user = await resolveSessionUser(neonSession);
  if (!user || !isMembershipCheckoutCustomer(user.email)) throw new Error('Account verification required');
  const selection = await resolveCheckoutPlan({ plan: planCode.toLowerCase() });
  if (!selection) throw new Error('Plan or price unavailable');
  redirect(await startMembershipCheckout(user, selection));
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
  });

  if (!user) {
    throw new Error('User not found');
  }

  const stripe = getStripe();
  const stripeCustomerId = await getMembershipCustomer(user);

  const appUrl = billingOrigin();

  const session = await stripe.billingPortal.sessions.create({
    customer: stripeCustomerId,
    return_url: `${appUrl}${returnPath}`,
  });

  redirect(session.url);
}
