import type Stripe from 'stripe';
import { businessAgreementDigestMatches, businessAgreementTestMode } from '@/lib/business-membership-agreement';
import { getPrisma } from '@/lib/db';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import { getStripe } from '@/lib/stripe';

const retryWindow = 23 * 60 * 60 * 1000;
const purpose = 'business_membership_invoice_request';

function stripeInvoiceMode() {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (key.includes('unconfigured')) return null;
  if (businessAgreementTestMode()) return /^(sk|rk|rkcs)_test_/.test(key) ? false : null;
  return /^(sk|rk|rkcs)_live_/.test(key) ? true : null;
}

export function businessInvoiceDeliveryActive() {
  return process.env.OTW_BUSINESS_INVOICE_DELIVERY_ACTIVE === 'true' &&
    stripeInvoiceMode() !== null &&
    (!businessAgreementTestMode() || (process.env.OTW_STAGING_BUSINESS_INVOICE_DELIVERY === 'true' &&
      Date.parse(process.env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '') > Date.now()));
}

export function customerIdOf(invoice: Stripe.Invoice) {
  return typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
}

export function matchesBusinessMembershipInvoice(invoice: Stripe.Invoice, invoiceId: string, input: {
  requestId: string; planName: string; amountCents: number; livemode: boolean; customerId: string;
}) {
  const [line] = invoice.lines.data;
  return invoice.id === invoiceId && invoice.livemode === input.livemode &&
    invoice.auto_advance === false && invoice.collection_method === 'send_invoice' &&
    customerIdOf(invoice) === input.customerId && invoice.currency === 'usd' &&
    invoice.metadata?.purpose === purpose && invoice.metadata.requestId === input.requestId &&
    invoice.metadata.planName === input.planName && invoice.metadata.amountCents === String(input.amountCents) &&
    invoice.total === input.amountCents && !invoice.lines.has_more && invoice.lines.data.length === 1 &&
    line.amount === input.amountCents && line.currency === 'usd' && line.metadata?.requestId === input.requestId;
}

function hostedInvoiceUrl(invoice: Stripe.Invoice) {
  if (!invoice.hosted_invoice_url || (invoice.status !== 'open' && invoice.status !== 'paid')) return null;
  const url = URL.parse(invoice.hosted_invoice_url);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['invoice.stripe.com', 'pay.stripe.com'].includes(url.hostname)) return null;
  return url.toString();
}

export async function releaseBusinessMembershipInvoice(requestId: string, adminId: string, resume: boolean) {
  const livemode = stripeInvoiceMode();
  if (livemode === null || !businessInvoiceDeliveryActive()) return 'disabled';
  const db = getPrisma();
  const request = await db.businessMembershipInvoiceRequest.findUnique({
    where: { id: requestId },
    include: {
      invoiceDelivery: true,
      agreements: { where: { testMode: !livemode }, orderBy: { version: 'desc' }, take: 1 },
    },
  });
  const agreement = request?.agreements[0];
  if (!request?.userId || request.status !== 'CONVERTED' || request.invoiceWorkflowType !== 'STRIPE_DRAFT_READY' ||
      !request.stripeInvoiceId || !agreement?.acceptedAt || agreement.withdrawnAt ||
      agreement.ownerUserId !== request.userId || agreement.acceptedByUserId !== request.userId ||
      agreement.planName !== request.planName || !businessAgreementDigestMatches(agreement)) return 'unavailable';

  let delivery = request.invoiceDelivery;
  if (delivery?.releasedAt) return 'released';
  if (resume !== Boolean(delivery)) return delivery ? 'review' : 'unavailable';

  try {
    const stripe = getStripe();
    const invoiceId = request.stripeInvoiceId;
    let invoice = await stripe.invoices.retrieve(invoiceId);
    const customerId = customerIdOf(invoice);
    if (!customerId) return 'review';
    const expected = {
      requestId, planName: agreement.planName, amountCents: agreement.monthlyAmountCents, livemode, customerId,
    };
    if (!matchesBusinessMembershipInvoice(invoice, invoiceId, expected)) return 'review';
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted || customer.id !== customerId || customer.livemode !== livemode ||
        customer.metadata?.purpose !== purpose || customer.metadata.requestId !== requestId ||
        customer.email?.toLowerCase().trim() !== request.primaryContactEmail.toLowerCase().trim()) return 'review';

    if (!delivery) {
      if (invoice.status !== 'draft' || invoice.amount_due !== agreement.monthlyAmountCents ||
          invoice.amount_paid !== 0) return 'review';
      try {
        delivery = await db.businessMembershipInvoiceDelivery.create({
          data: { invoiceRequestId: requestId, agreementId: agreement.id, stripeInvoiceId: invoiceId,
            stripeCustomerId: customerId, livemode, requestedById: adminId },
        });
      } catch (error) {
        if (prismaTransactionErrorCode(error) === 'P2002') return 'review';
        throw error;
      }
    } else if (delivery.agreementId !== agreement.id || delivery.stripeInvoiceId !== invoiceId ||
        delivery.stripeCustomerId !== customerId || delivery.livemode !== livemode) {
      return 'review';
    }

    if (invoice.status === 'draft') {
      if (Date.now() - delivery.createdAt.getTime() >= retryWindow ||
          invoice.amount_due !== agreement.monthlyAmountCents || invoice.amount_paid !== 0) return 'review';
      invoice = await stripe.invoices.finalizeInvoice(invoiceId, { auto_advance: false }, {
        idempotencyKey: `otw_business_invoice_release:${invoiceId}`,
      });
    }
    if (!matchesBusinessMembershipInvoice(invoice, invoiceId, expected) || !hostedInvoiceUrl(invoice)) return 'review';
    await db.businessMembershipInvoiceDelivery.updateMany({
      where: { invoiceRequestId: requestId, releasedAt: null },
      data: { releasedAt: new Date() },
    });
    return 'released';
  } catch {
    return 'review';
  }
}

export async function getOwnBusinessInvoiceUrl(requestId: string, ownerUserId: string) {
  const livemode = stripeInvoiceMode();
  if (livemode === null) return null;
  try {
    const delivery = await getPrisma().businessMembershipInvoiceDelivery.findFirst({
      where: { invoiceRequestId: requestId, livemode, releasedAt: { not: null },
        invoiceRequest: { userId: ownerUserId },
        agreement: { acceptedByUserId: ownerUserId, ownerUserId, acceptedAt: { not: null }, withdrawnAt: null },
      },
      include: { agreement: true },
    });
    if (!delivery || delivery.agreement.testMode === livemode ||
        !businessAgreementDigestMatches(delivery.agreement)) return null;
    const invoice = await getStripe().invoices.retrieve(delivery.stripeInvoiceId);
    if (!matchesBusinessMembershipInvoice(invoice, delivery.stripeInvoiceId, {
      requestId, livemode, planName: delivery.agreement.planName,
      amountCents: delivery.agreement.monthlyAmountCents, customerId: delivery.stripeCustomerId,
    })) return null;
    return hostedInvoiceUrl(invoice);
  } catch {
    return null;
  }
}
