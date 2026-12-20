import type { Prisma } from '@prisma/client';
import type Stripe from 'stripe';
import { businessAgreementDigestMatches } from '@/lib/business-membership-agreement';
import { matchesBusinessMembershipInvoice } from '@/lib/business-membership-invoice-delivery';
import { getStripe } from '@/lib/stripe';

const purpose = 'business_membership_invoice_request';
const invoicePaymentApi = { apiVersion: '2026-02-25.clover' };
const maxCents = 2147483647;

function reference(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

export function businessInvoiceEventId(event: Stripe.Event) {
  if (event.account) return undefined;
  if (event.type === 'invoice_payment.paid') return reference(event.data.object.invoice);
  if ((event.type === 'invoice.payment_succeeded' || event.type === 'invoice.paid') &&
      event.data.object.metadata?.purpose === purpose) return event.data.object.id;
}

async function fundingEvidence(stripe: Stripe, payment: Stripe.InvoicePayment, customerId: string, amountPaid: number) {
  const source = payment.payment;
  if (source.type === 'payment_intent') {
    const id = reference(source.payment_intent);
    if (!id) throw new Error('Missing invoice payment intent');
    const intent = await stripe.paymentIntents.retrieve(id, {}, invoicePaymentApi);
    if (intent.id !== id || intent.livemode !== payment.livemode || intent.currency !== 'usd' ||
        reference(intent.customer) !== customerId || intent.status !== 'succeeded' ||
        !Number.isSafeInteger(intent.amount_received) || intent.amount_received < amountPaid) throw new Error('Unverified invoice payment intent');
    return { reference: id, charge: reference(intent.latest_charge) ?? null, capturedCents: intent.amount_received };
  }
  if (source.type === 'charge') {
    const id = reference(source.charge);
    if (!id) throw new Error('Missing invoice charge');
    const charge = await stripe.charges.retrieve(id, {}, invoicePaymentApi);
    if (charge.id !== id || charge.livemode !== payment.livemode || charge.currency !== 'usd' ||
        reference(charge.customer) !== customerId || !charge.paid || !charge.captured ||
        charge.status !== 'succeeded' || !Number.isSafeInteger(charge.amount_captured) || charge.amount_captured < amountPaid) {
      throw new Error('Unverified invoice charge');
    }
    return { reference: id, charge: id, capturedCents: charge.amount_captured };
  }
  // Stripe PaymentRecords can represent payments processed outside Stripe.
  return null;
}

export async function prepareBusinessInvoiceReconciliation(
  db: Prisma.TransactionClient, invoiceId: string, eventLivemode: boolean,
) {
  const delivery = await db.businessMembershipInvoiceDelivery.findUnique({
    where: { stripeInvoiceId: invoiceId },
    include: { agreement: true, invoiceRequest: { select: { userId: true, stripeInvoiceId: true } } },
  });
  if (!delivery) return null;
  const { agreement, invoiceRequest, invoiceRequestId, livemode, stripeCustomerId } = delivery;
  if (!delivery.releasedAt || !agreement.acceptedAt || agreement.withdrawnAt || agreement.testMode === livemode ||
      !invoiceRequest.userId || agreement.ownerUserId !== invoiceRequest.userId ||
      agreement.acceptedByUserId !== invoiceRequest.userId || invoiceRequest.stripeInvoiceId !== invoiceId ||
      eventLivemode !== livemode || !businessAgreementDigestMatches(agreement)) {
    throw new Error('Unverified business invoice release');
  }

  const reconciledAt = new Date();
  const stripe = getStripe();
  const invoice = await stripe.invoices.retrieve(invoiceId, {}, invoicePaymentApi);
  if (!matchesBusinessMembershipInvoice(invoice, invoiceId, {
    requestId: invoiceRequestId, planName: agreement.planName, amountCents: agreement.monthlyAmountCents,
    livemode, customerId: stripeCustomerId,
  }) || !Number.isInteger(invoice.amount_paid) || invoice.amount_paid < 0 || invoice.amount_paid > maxCents) {
    throw new Error('Unverified business invoice');
  }

  const receipts = [];
  const seen = new Set<string>();
  const byFundingSource = new Map<string, number>();
  const payments = stripe.invoicePayments.list({ invoice: invoiceId, status: 'paid', limit: 100 }, invoicePaymentApi);
  for await (const payment of payments) {
    if (!payment.id || seen.has(payment.id) || payment.status !== 'paid' || payment.livemode !== livemode ||
        payment.currency !== 'usd' || reference(payment.invoice) !== invoiceId ||
        payment.amount_paid === null || !Number.isInteger(payment.amount_paid) ||
        payment.amount_paid < 0 || payment.amount_paid > maxCents) throw new Error('Invalid invoice payment allocation');
    seen.add(payment.id);
    if (!payment.amount_paid) continue;
    const funding = await fundingEvidence(stripe, payment, stripeCustomerId, payment.amount_paid);
    if (!funding) continue;
    const paidAt = payment.status_transitions.paid_at;
    if (!paidAt || !Number.isSafeInteger(paidAt) || paidAt < 0) throw new Error('Missing invoice payment date');
    const allocated = (byFundingSource.get(funding.reference) ?? 0) + payment.amount_paid;
    if (allocated > funding.capturedCents) throw new Error('Invoice allocations exceed source payment');
    byFundingSource.set(funding.reference, allocated);

    receipts.push({
      stripeReference: payment.id, amountCents: payment.amount_paid,
      userId: invoiceRequest.userId, businessInvoiceRequestId: invoiceRequestId,
      status: 'SUCCEEDED', provider: 'STRIPE', currency: 'usd', createdAt: new Date(paidAt * 1000),
      metadata: {
        purpose: 'business_membership_invoice_payment',
        stripeInvoiceId: invoiceId, fundingReference: funding.reference,
        chargeId: funding.charge, livemode,
      },
    });
  }
  if (receipts.reduce((sum, receipt) => sum + receipt.amountCents, 0) > invoice.amount_paid) {
    throw new Error('Invoice payment allocation changed during reconciliation');
  }
  return { invoiceRequestId, providerPaidCents: invoice.amount_paid, reconciledAt, receipts };
}

export async function recordBusinessInvoiceReconciliation(
  tx: Prisma.TransactionClient,
  result: NonNullable<Awaited<ReturnType<typeof prepareBusinessInvoiceReconciliation>>>,
) {
  if (result.receipts.length) {
    await tx.paymentTransaction.createMany({ data: result.receipts, skipDuplicates: true });
    const recorded = await tx.paymentTransaction.findMany({
      where: { stripeReference: { in: result.receipts.map(({ stripeReference }) => stripeReference) } },
    });
    const byReference = new Map(recorded.map((receipt) => [receipt.stripeReference, receipt]));
    for (const receipt of result.receipts) {
      const row = byReference.get(receipt.stripeReference);
      const metadata = row?.metadata as Partial<typeof receipt.metadata> | null | undefined;
      if (row?.businessInvoiceRequestId !== receipt.businessInvoiceRequestId || row.userId !== receipt.userId ||
          row.amountCents !== receipt.amountCents || row.currency !== receipt.currency ||
          row.provider !== receipt.provider || row.status !== receipt.status ||
          metadata?.fundingReference !== receipt.metadata.fundingReference ||
          metadata.purpose !== receipt.metadata.purpose || metadata.stripeInvoiceId !== receipt.metadata.stripeInvoiceId ||
          metadata.livemode !== receipt.metadata.livemode || row.createdAt.getTime() !== receipt.createdAt.getTime()) throw new Error('Business invoice payment reference conflict');
    }
  }
  await tx.businessMembershipInvoiceDelivery.updateMany({
    where: { invoiceRequestId: result.invoiceRequestId, OR: [{ reconciledAt: null }, { reconciledAt: { lt: result.reconciledAt } }] },
    data: { providerPaidCents: result.providerPaidCents, reconciledAt: result.reconciledAt },
  });
}
