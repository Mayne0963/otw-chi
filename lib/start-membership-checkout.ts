import { CREDIT_MODEL } from '@/lib/otw-config';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '@/lib/db';
import { billingOrigin, type resolveCheckoutPlan } from '@/lib/membership-checkout';
import { getStripe } from '@/lib/stripe';

export class MembershipCheckoutConflict extends Error {}

type User = { id: string; neonAuthId: string; email: string };
type Selection = NonNullable<Awaited<ReturnType<typeof resolveCheckoutPlan>>>;

const transactionOptions = {
  maxWait: 15000,
  timeout: 25000,
  isolationLevel: 'ReadCommitted',
} as const;

async function lockMembership(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'membership-checkout:' + userId}, 0))::text`;
}

async function bindCustomer(
  tx: Prisma.TransactionClient,
  stripe: ReturnType<typeof getStripe>,
  user: User,
) {
  const membership = await tx.membershipSubscription.findUnique({ where: { userId: user.id } });
  if (membership?.stripeCustomerId) return membership.stripeCustomerId;

  const customer = await stripe.customers.create(
    { email: user.email, metadata: { userId: user.id, neonAuthUserId: user.neonAuthId } },
    { idempotencyKey: `membership-customer:${user.id}` },
  );
  await tx.membershipSubscription.upsert({
    where: { userId: user.id },
    update: { stripeCustomerId: customer.id },
    create: { userId: user.id, stripeCustomerId: customer.id, status: 'INACTIVE' },
  });
  return customer.id;
}

export async function getMembershipCustomer(user: User) {
  const stripe = getStripe();
  return getPrisma().$transaction(async (tx) => {
    await lockMembership(tx, user.id);
    return bindCustomer(tx, stripe, user);
  }, transactionOptions);
}

export async function startMembershipCheckout(user: User, selection: Selection) {
  const appUrl = billingOrigin();
  const stripe = getStripe();

  return getPrisma().$transaction(async (tx) => {
    await lockMembership(tx, user.id);
    const customerId = await bindCustomer(tx, stripe, user);

    const sessions = await stripe.checkout.sessions.list({
      customer: customerId,
      status: 'open',
      limit: 100,
    });
    if (sessions.has_more) {
      throw new MembershipCheckoutConflict('Contact OTW to review existing checkout sessions.');
    }
    const open = sessions.data.filter(
      ({ status, mode }) => status === 'open' && mode === 'subscription',
    );
    // Check subscriptions after listing open sessions so a checkout completing between
    // provider reads cannot be mistaken for an account that has never subscribed.
    for await (const subscription of stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 100,
    })) {
      if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') {
        throw new MembershipCheckoutConflict(
          'Manage your existing subscription in the billing portal.',
        );
      }
    }
    if (open.length) {
      const [current] = open;
      if (
        open.length === 1 &&
        current.metadata?.userId === user.id &&
        current.metadata.priceId === selection.priceId &&
        current.url
      )
        return current.url;
      throw new MembershipCheckoutConflict(
        'Complete or let your existing checkout expire before starting another.',
      );
    }

    const history = await stripe.checkout.sessions.list({ customer: customerId, limit: 1 });
    const metadata = {
      userId: user.id,
      neonAuthUserId: user.neonAuthId,
      planId: selection.id ?? '',
      planCode: selection.code,
      planName: selection.name,
      priceId: selection.priceId,
      creditModel: CREDIT_MODEL,
      creditCents: String(selection.creditsCents),
    };
    const session = await stripe.checkout.sessions.create(
      {
        customer: customerId,
        mode: 'subscription',
        payment_method_types: ['card'],
        payment_method_collection: 'if_required',
        allow_promotion_codes: true,
        line_items: [{ price: selection.priceId, quantity: 1 }],
        client_reference_id: user.id,
        metadata,
        subscription_data: { metadata },
        success_url: `${appUrl}/membership/manage?success=1&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}/membership/manage?canceled=1`,
      },
      { idempotencyKey: `membership-checkout:${user.id}:${history.data[0]?.id ?? 'first'}` },
    );

    if (session.status !== 'open' || !session.url)
      throw new Error('Checkout session is unavailable');
    return session.url;
  }, transactionOptions);
}
