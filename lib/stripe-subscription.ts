import type Stripe from 'stripe';
import type { MembershipStatus } from '@prisma/client';

export const statusMap: Record<string, MembershipStatus> = {
  active: 'ACTIVE',
  past_due: 'PAST_DUE',
  canceled: 'CANCELED',
  unpaid: 'PAST_DUE',
  incomplete: 'TRIALING',
  incomplete_expired: 'CANCELED',
  trialing: 'TRIALING',
  paused: 'INACTIVE',
};

export function resolveCurrentPeriodEndDate(subscription: Stripe.Subscription): Date | undefined {
  const currentPeriodEnd =
    (subscription as Stripe.Subscription & { current_period_end?: number }).current_period_end ??
    subscription.items.data[0]?.current_period_end;
  if (typeof currentPeriodEnd !== 'number') return undefined;
  return new Date(currentPeriodEnd * 1000);
}
