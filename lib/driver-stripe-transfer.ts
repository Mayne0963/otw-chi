import { getPrisma } from './db';
import { claimDriverPayoutForStripe, settleDriverPayout } from './driver-payout';
import { getStripe } from './stripe';
import type Stripe from 'stripe';

export function stripeDriverTransfersActive() {
  return process.env.OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE === 'true' && process.env.OTW_SYNTHETIC_STAGING !== 'true';
}

function connectedAccountId(driverId: string) {
  return process.env[`STRIPE_CONNECT_ACCOUNT_${driverId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`]?.trim();
}

function matchesPayout(transfer: Stripe.Transfer, payout: { id: string; driverId: string; totalCents: number }, destination: string) {
  return transfer.amount === payout.totalCents && transfer.currency === 'usd' &&
    (typeof transfer.destination === 'string' ? transfer.destination : transfer.destination?.id) === destination &&
    transfer.transfer_group === payout.id && transfer.metadata.payoutId === payout.id &&
    transfer.metadata.driverId === payout.driverId && !transfer.reversed && transfer.amount_reversed === 0;
}

export async function startDriverStripeTransfer(payoutId: string) {
  if (!stripeDriverTransfersActive()) return 'disabled';
  const payout = await getPrisma().driverPayout.findUnique({ where: { id: payoutId } });
  if (!payout || payout.status !== 'processing' || payout.payoutMethod !== 'manual') return 'unavailable';

  const destination = connectedAccountId(payout.driverId);
  if (!destination) return 'unverified_account';
  const stripe = getStripe();

  try {
    const account = await stripe.v2.core.accounts.retrieve(destination, { include: ['configuration.recipient'] });
    if (account.id !== destination || account.metadata?.driverId !== payout.driverId ||
        account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status !== 'active') {
      return 'unverified_account';
    }
  } catch {
    return 'unverified_account';
  }

  if (!(await claimDriverPayoutForStripe(payout.id, payout.driverId))) return 'unavailable';

  try {
    const transfer = await stripe.transfers.create({
      amount: payout.totalCents, currency: 'usd', destination, transfer_group: payout.id,
      metadata: { payoutId: payout.id, driverId: payout.driverId },
    }, { idempotencyKey: `driver_payout_${payout.id}` });

    if (!matchesPayout(transfer, payout, destination)) return 'needs_reconciliation';
    return (await settleDriverPayout(payout.id, payout.driverId, 'stripe', 'paid')) ? 'paid' : 'needs_reconciliation';
  } catch {
    // A timeout or lost response does not prove that no money moved.
    return 'needs_reconciliation';
  }
}

export async function reconcileDriverStripeTransfer(payoutId: string) {
  const payout = await getPrisma().driverPayout.findUnique({ where: { id: payoutId } });
  if (!payout || payout.status !== 'processing' || payout.payoutMethod !== 'stripe') return 'unavailable';
  const destination = connectedAccountId(payout.driverId);
  if (!destination) return 'unverified_account';

  try {
    const transfers = await getStripe().transfers.list({ transfer_group: payout.id, limit: 2 });
    if (transfers.has_more || transfers.data.length !== 1 || !matchesPayout(transfers.data[0], payout, destination)) {
      return 'needs_reconciliation';
    }
    return (await settleDriverPayout(payout.id, payout.driverId, 'stripe', 'paid')) ? 'paid' : 'needs_reconciliation';
  } catch {
    return 'needs_reconciliation';
  }
}
