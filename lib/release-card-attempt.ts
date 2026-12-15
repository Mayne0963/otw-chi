import { getStripe } from '@/lib/stripe';

// Release only an unpaid card attempt before switching methods or canceling. A payment already
// processing or completed must finish reconciliation before another method can win.
export async function releaseCardAttempt(
  requestId: string,
  sessionId: string | null,
  intentId: string | null,
  purpose: 'delivery_fee' | 'overage_payment',
) {
  if (!sessionId && !intentId) return true;
  const stripe = getStripe();
  if (sessionId) {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (
      session.id !== sessionId ||
      session.metadata?.deliveryRequestId !== requestId ||
      session.metadata.purpose !== 'order_payment'
    )
      return false;
    if (session.status === 'open') {
      if ((await stripe.checkout.sessions.expire(sessionId)).status !== 'expired') return false;
    } else if (session.status !== 'expired') return false;
  }
  if (intentId) {
    const intent = await stripe.paymentIntents.retrieve(intentId);
    if (
      intent.id !== intentId ||
      intent.metadata.deliveryRequestId !== requestId ||
      intent.metadata.purpose !== purpose
    )
      return false;
    if (intent.status === 'canceled') return true;
    if (!['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status))
      return false;
    return (await stripe.paymentIntents.cancel(intentId)).status === 'canceled';
  }
  return true;
}
