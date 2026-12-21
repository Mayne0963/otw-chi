import type Stripe from 'stripe';
import { getPrisma } from '@/lib/db';
import { getBusinessMembershipInvoicePlanConfig } from '@/lib/business-membership-invoice';
import { getStripe } from '@/lib/stripe';
import { BUSINESS_COUNTRY_LABELS, BUSINESS_COUNTRY_VALUES } from '@/lib/business-membership-profile';

const pendingTestWorkflow = 'STRIPE_DRAFT_PENDING_TEST';
const pendingLiveWorkflow = 'STRIPE_DRAFT_PENDING_LIVE';

export function businessStripeDraftPending(workflow: string | null) {
  return workflow === pendingTestWorkflow || workflow === pendingLiveWorkflow;
}
const readyWorkflow = 'STRIPE_DRAFT_READY';
const retryWindow = 23 * 60 * 60 * 1000;
const purpose = 'business_membership_invoice_request';

function draftMode() {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (process.env.OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE !== 'true') return null;
  if (process.env.OTW_SYNTHETIC_STAGING === 'true' &&
      (process.env.OTW_STAGING_BUSINESS_STRIPE_DRAFTS !== 'true' ||
        !(Date.parse(process.env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '') > Date.now()))) return null;
  if (/^(sk|rk|rkcs)_test_/.test(key) && !key.includes('unconfigured')) return false;
  if (process.env.VERCEL_ENV === 'production' && process.env.OTW_SYNTHETIC_STAGING !== 'true' &&
      /^(sk|rk|rkcs)_live_/.test(key)) return true;
  return null;
}

export function businessStripeDraftsActive() {
  return draftMode() !== null;
}

export function businessStripeDraftAmount(planName: string) {
  const config = getBusinessMembershipInvoicePlanConfig(planName);
  // Starting prices and custom plans need a reviewed quote.
  return ['OTW BUSINESS CORE', 'OTW BUSINESS PRO'].includes(config.normalizedPlanName) ? config.amountCents : null;
}

function matchesDraft(invoice: Stripe.Invoice, id: string, customerId: string, livemode: boolean) {
  return invoice.status === 'draft' && invoice.auto_advance === false &&
    invoice.collection_method === 'send_invoice' && invoice.livemode === livemode &&
    invoice.currency === 'usd' && invoice.metadata?.purpose === purpose &&
    invoice.metadata?.requestId === id &&
    (typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id) === customerId;
}

export async function prepareBusinessMembershipDraft(requestId: string, resume: boolean) {
  const livemode = draftMode();
  if (livemode === null) return 'disabled';
  const pendingWorkflow = livemode ? pendingLiveWorkflow : pendingTestWorkflow;
  const db = getPrisma();
  const request = await db.businessMembershipInvoiceRequest.findUnique({ where: { id: requestId } });
  const cents = request ? businessStripeDraftAmount(request.planName) : null;
  if (!request || !cents) return 'unavailable';
  if (request.invoiceWorkflowType === readyWorkflow && request.stripeInvoiceId) return 'ready';

  let started = request.invoiceStartedAt;
  if (resume) {
    if (request.invoiceWorkflowType !== pendingWorkflow || !started ||
        Date.now() - started.getTime() >= retryWindow) return 'review';
  } else {
    started = new Date();
    const reserved = await db.businessMembershipInvoiceRequest.updateMany({
      where: {
        id: request.id, status: 'REVIEWED', invoiceWorkflowType: null, invoiceStartedAt: null, stripeInvoiceId: null,
      },
      data: { invoiceWorkflowType: pendingWorkflow, invoiceStartedAt: started },
    });
    if (!reserved.count) return 'unavailable';
  }

  const metadata = { purpose, requestId: request.id, planName: request.planName, amountCents: String(cents) };
  const key = (step: string) => ({ idempotencyKey: `otw_business_draft:${request.id}:${step}` });
  let invoiceId = request.stripeInvoiceId;
  try {
    const stripe = getStripe();
    const requestedCountry = request.primaryBusinessCountry.trim().toUpperCase();
    const country = BUSINESS_COUNTRY_VALUES.find(value => value !== 'OTHER' &&
      (value === requestedCountry || BUSINESS_COUNTRY_LABELS[value].toUpperCase() === requestedCountry));
    const customer = await stripe.customers.create({
      email: request.primaryContactEmail, name: request.primaryContactFullName,
      phone: request.primaryContactPhone,
      address: {
        line1: request.primaryBusinessStreetAddress,
        city: request.primaryBusinessCity,
        state: request.primaryBusinessStateProvince,
        postal_code: request.primaryBusinessPostalCode,
        country,
      },
      metadata,
    }, key('customer'));
    if (!customer.id || customer.livemode !== livemode || customer.metadata?.requestId !== request.id) return 'review';

    const invoice = invoiceId
      ? await stripe.invoices.retrieve(invoiceId)
      : await stripe.invoices.create({
        customer: customer.id, collection_method: 'send_invoice', days_until_due: 30,
        currency: 'usd', auto_advance: false, pending_invoice_items_behavior: 'exclude',
        description: `${request.planName} membership draft`,
        metadata,
      }, key('invoice'));
    if (!invoice.id || (invoiceId && invoice.id !== invoiceId) ||
        !matchesDraft(invoice, request.id, customer.id, livemode) ||
        invoice.metadata?.amountCents !== String(cents)) return 'review';

    invoiceId = invoice.id;
    const linked = await db.businessMembershipInvoiceRequest.updateMany({
      where: {
        id: request.id, invoiceWorkflowType: pendingWorkflow, invoiceStartedAt: started,
        OR: [{ stripeInvoiceId: null }, { stripeInvoiceId: invoiceId }],
      },
      data: { stripeInvoiceId: invoiceId },
    });
    if (!linked.count) return 'review';

    if (invoice.lines.data.length === 0 && !invoice.lines.has_more && invoice.total === 0) {
      await stripe.invoiceItems.create({
        customer: customer.id, invoice: invoiceId, amount: cents, currency: 'usd',
        discountable: false, description: request.planName, metadata,
      }, key('line'));
    }
    const verified = await stripe.invoices.retrieve(invoiceId);
    const line = verified.lines.data[0];
    if (verified.id !== invoiceId || !matchesDraft(verified, request.id, customer.id, livemode) ||
        verified.metadata?.amountCents !== String(cents) || verified.lines.has_more || verified.lines.data.length !== 1 ||
        verified.total !== cents || verified.amount_due !== cents || verified.amount_paid !== 0 ||
        line.amount !== cents || line.currency !== 'usd' || line.metadata?.requestId !== request.id) return 'review';

    const ready = await db.businessMembershipInvoiceRequest.updateMany({
      where: { id: request.id, invoiceWorkflowType: pendingWorkflow, invoiceStartedAt: started, stripeInvoiceId: invoiceId },
      data: { status: 'CONVERTED', invoiceWorkflowType: readyWorkflow },
    });
    return ready.count ? 'ready' : 'review';
  } catch {
    return 'review';
  }
}
