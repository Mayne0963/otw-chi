import { extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';
import { NextResponse } from 'next/server';
import { getPrisma } from '@/lib/db';
import { getStripe } from '@/lib/stripe';
import { statusMap, resolveCurrentPeriodEndDate } from '@/lib/stripe-subscription';
import { activateMembershipAtomically } from '@/lib/membership-activation';
import { consumerPlans, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function objectId(value: string | { id: string } | null) {
  return typeof value === 'string' ? value : value?.id;
}

async function syncPaidCheckout(sessionId: string, user: { id: string; neonAuthId: string }) {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ['subscription', 'subscription.latest_invoice'],
  });
  const metadata = session.metadata;
  const subject = metadata?.neonAuthUserId ?? metadata?.neonAuthId;
  if (
    (!metadata?.userId && !subject) ||
    (metadata?.userId && metadata.userId !== user.id) ||
    (subject && subject !== user.neonAuthId)
  )
    return;
  if (session.mode !== 'subscription' || session.payment_status !== 'paid' || !session.subscription) return;

  const subscription =
    typeof session.subscription === 'string'
      ? await stripe.subscriptions.retrieve(session.subscription, { expand: ['latest_invoice'] })
      : session.subscription;
  const stripeCustomerId = objectId(session.customer);
  const invoiceId = objectId(session.invoice);
  const latest = subscription.latest_invoice;
  // Old paid checkout URLs cannot be used to claim later renewals.
  if (
    subscription.status !== 'active' ||
    !stripeCustomerId ||
    objectId(subscription.customer) !== stripeCustomerId ||
    !invoiceId ||
    !latest ||
    typeof latest === 'string' ||
    latest.id !== invoiceId ||
    latest.status !== 'paid'
  )
    return;

  const item = subscription.items.data[0];
  const priceId = item?.price?.id;
  if (!priceId) return;
  const prisma = getPrisma();
  let planRecord = await prisma.membershipPlan.findUnique({ where: { stripePriceId: priceId } });
  if (!planRecord) {
    const prices = consumerPriceIdsFromEnv();
    const matches = consumerPlans.filter((plan) => prices[plan.code] === priceId);
    if (matches.length !== 1) return;
    planRecord = await prisma.membershipPlan.findUnique({ where: { name: matches[0].name } });
    if (planRecord?.stripePriceId) return;
  }
  if (!planRecord) return;
  await activateMembershipAtomically({
    userId: user.id,
    subscriptionId: subscription.id,
    stripeCustomerId,
    status: 'ACTIVE',
    currentPeriodEnd: resolveCurrentPeriodEndDate(subscription),
    priceId,
    planRecord,
    invoiceId,
    subscriptionMetadata: subscription.metadata,
    amountPaidCents: latest.amount_paid,
  });
}

export async function GET(req: Request) {
  try {
    const session = await getNeonSession();
    const neonAuthUserId = extractNeonAuthUserId(session);

    if (!neonAuthUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get('session_id');

    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { neonAuthId: neonAuthUserId } });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    if (sessionId) {
      try {
        await syncPaidCheckout(sessionId, user);
      } catch {
        // The webhook remains authoritative. Return the current durable state.
        console.warn('Billing sync deferred to webhook');
      }
    }

    // Get current status
    const membership = await prisma.membershipSubscription.findUnique({
      where: { userId: user.id },
      include: { plan: true },
    });

    const wallet = await prisma.serviceMilesWallet.findUnique({
      where: { userId: user.id },
    });

    return NextResponse.json({
      active: membership?.status === 'ACTIVE',
      status: membership?.status || 'INACTIVE',
      balanceMiles: wallet?.balanceMiles || 0,
      planName: membership?.plan?.name || 'None',
    });
  } catch (error) {
    console.error('[Billing Sync] Error:', error);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}

export async function POST(_req: Request) {
  try {
    const session = await getNeonSession();
    const neonAuthUserId = extractNeonAuthUserId(session);

    if (!neonAuthUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { neonAuthId: neonAuthUserId } });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // 1. Get Customer ID
    let stripeCustomerId: string | null = null;

    const membership = await prisma.membershipSubscription.findUnique({
      where: { userId: user.id },
    });
    stripeCustomerId = membership?.stripeCustomerId ?? null;

    const stripe = getStripe();

    // Email only narrows the lookup. Require immutable account metadata.
    if (!stripeCustomerId && user.email) {
      const customers = await stripe.customers.list({ email: user.email, limit: 100 });
      const matches = customers.data.filter((customer) => {
        const metadata = customer.metadata;
        const subject = metadata.neonAuthUserId ?? metadata.neonAuthId;
        return metadata.userId === user.id && (!subject || subject === user.neonAuthId);
      });
      if (!customers.has_more && matches.length === 1) stripeCustomerId = matches[0].id;
    }

    if (!stripeCustomerId) {
      return NextResponse.json({
        synced: false,
        message: 'No Stripe customer record found.',
      });
    }

    // 2. Fetch Active Subscription
    // We want the most relevant one (active or trialing)
    const subscriptions = await stripe.subscriptions.list({
      customer: stripeCustomerId,
      status: 'all', // Fetch all to handle canceled/past_due updates too
      limit: 100,
    });

    if (subscriptions.data.length === 0) {
      return NextResponse.json({
        synced: true,
        active: false,
        message: 'No subscriptions found in Stripe.',
      });
    }

    const live = subscriptions.data.filter((item) => statusMap[item.status] !== 'CANCELED');
    const conflict = () => NextResponse.json({ error: 'Subscription reconciliation pending' }, { status: 409 });
    if (subscriptions.has_more || live.length > 1) return conflict();
    const sub = live[0] ?? subscriptions.data.find((item) => item.id === membership?.stripeSubId)
      ?? subscriptions.data[0];
    if (membership?.stripeSubId === sub.id && membership.status === 'CANCELED' && live.length) {
      return conflict();
    }
    if (membership?.stripeSubId && membership.stripeSubId !== sub.id &&
        !subscriptions.data.some((item) => item.id === membership.stripeSubId)) return conflict();
    const subject = sub.metadata.neonAuthUserId ?? sub.metadata.neonAuthId;
    if (
      objectId(sub.customer) !== stripeCustomerId ||
      (subject && subject !== user.neonAuthId) ||
      (sub.metadata.userId && sub.metadata.userId !== user.id)
    ) {
      return NextResponse.json({ error: 'Subscription owner mismatch' }, { status: 409 });
    }
    const status = statusMap[sub.status] ?? 'INACTIVE';
    const currentPeriodEnd = resolveCurrentPeriodEndDate(sub);
    const priceId = sub.items.data[0]?.price.id;
    const plan = priceId && (await prisma.membershipPlan.findUnique({ where: { stripePriceId: priceId } }));
    if (!plan) return NextResponse.json({ error: 'Unrecognized subscription plan' }, { status: 409 });

    // Compare against the binding read before the remote call. A webhook
    // committed in the meantime takes precedence over this snapshot.
    const data = {
      status, currentPeriodEnd, stripeCustomerId, stripeSubId: sub.id, stripePriceId: priceId, planId: plan.id,
    };
    const result = membership
      ? await prisma.membershipSubscription.updateMany({
          where: {
            id: membership.id, stripeSubId: membership.stripeSubId, stripeCustomerId: membership.stripeCustomerId,
            status: membership.status, planId: membership.planId, currentPeriodEnd: membership.currentPeriodEnd,
            stripePriceId: membership.stripePriceId,
          },
          data,
        })
      : await prisma.membershipSubscription.createMany({
          data: [{ userId: user.id, ...data }], skipDuplicates: true,
        });
    if (!result.count) return conflict();

    return NextResponse.json({
      synced: true,
      status,
      plan: plan?.name,
    });
  } catch (error) {
    console.error('Billing sync error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
