import { stagingEnvironmentErrors } from '../staging-env.mjs';

export const invoiceEvents = ['invoice_payment.paid', 'invoice.payment_succeeded', 'invoice.paid'];

export function verifyPreviewDeployment(env, deployment) {
  const target = new URL(env.OTW_QA_PREVIEW_URL);
  if (target.protocol !== 'https:' || !target.hostname.endsWith('.vercel.app') || target.username || target.password ||
      target.port || target.pathname !== '/' || target.search || target.hash ||
      deployment.name !== 'otw-chi' || deployment.target !== 'preview' || deployment.readyState !== 'READY' ||
      deployment.id !== env.OTW_QA_DEPLOYMENT_ID || deployment.url !== target.hostname) {
    throw new Error('unexpected_preview_deployment');
  }
  return target.origin;
}

export function verifyQaEnvironment(env, deployment, now = Date.now()) {
  const origin = verifyPreviewDeployment(env, deployment);
  if (env.OTW_STAGING_DB_NAME !== 'otw_synthetic_staging' || env.OTW_SYNTHETIC_STAGING !== 'true' ||
      (env.VERCEL_ENV && env.VERCEL_ENV !== 'preview') || !env.VERCEL_OIDC_TOKEN || !env.STRIPE_WEBHOOK_SECRET ||
      !/^(sk|rk|rkcs)_test_/.test(env.STRIPE_SECRET_KEY ?? '') ||
      !(Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '') > now)) throw new Error('unsafe_qa_environment');
  // The CLI runner may omit built-in deployment variables. Its authenticated
  // inspection above establishes Preview; the build guard checks provider bindings.
  const errors = stagingEnvironmentErrors({ ...env, VERCEL_ENV: 'preview', VERCEL_URL: deployment.url, VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001' });
  if (errors.length) throw new Error('unsafe_staging_bindings');
  if (!/^in_[A-Za-z0-9]+$/.test(env.OTW_QA_INVOICE_ID ?? '')) throw new Error('invalid_fixture_invoice');
  return origin;
}

export function verifyInvoiceFixture(delivery, invoice, customer) {
  const request = delivery?.invoiceRequest;
  const agreement = delivery?.agreement;
  const syntheticEmail = value => typeof value === 'string' && /^qa-[^@]+@example\.invalid$/.test(value);
  if (!delivery?.releasedAt || delivery.livemode !== false || agreement?.testMode !== true || !request?.userId ||
      !agreement.acceptedAt || agreement.withdrawnAt || request?.userId !== agreement.ownerUserId ||
      agreement.acceptedByUserId !== request.userId || !syntheticEmail(request.user?.email) ||
      !syntheticEmail(request.primaryContactEmail) || !agreement.terms?.startsWith('SYNTHETIC TEST ONLY.') ||
      invoice.id !== delivery.stripeInvoiceId || invoice.id !== request.stripeInvoiceId ||
      invoice.livemode !== false || invoice.currency !== 'usd' || invoice.total !== agreement.monthlyAmountCents ||
      !['open', 'paid'].includes(invoice.status) || invoice.auto_advance !== false ||
      invoice.collection_method !== 'send_invoice' || invoice.metadata?.requestId !== request.id ||
      invoice.metadata?.purpose !== 'business_membership_invoice_request' ||
      invoice.customer !== delivery.stripeCustomerId || customer.id !== delivery.stripeCustomerId ||
      customer.livemode !== false || !syntheticEmail(customer.email) || customer.metadata?.requestId !== request.id) {
    throw new Error('unverified_synthetic_invoice');
  }
}

export function invoiceIdForEvent(event) {
  if (event.type === 'invoice_payment.paid') {
    const invoice = event.data?.object?.invoice;
    return typeof invoice === 'string' ? invoice : invoice?.id;
  }
  if (['invoice.paid', 'invoice.payment_succeeded'].includes(event.type) &&
      event.data?.object?.metadata?.purpose === 'business_membership_invoice_request') return event.data.object.id;
  return null;
}

export async function forwardInvoiceEvent({ stripe, body, signature, listenerSecret, webhookSecret, invoiceId, origin, oidcToken }, send = fetch) {
  let event;
  try { event = stripe.webhooks.constructEvent(body, signature, listenerSecret); }
  catch { return { status: 400, outcome: 'invalid_signature' }; }
  if (listenerSecret !== webhookSecret) return { status: 503, outcome: 'unbound_listener' };
  if (!event.id || event.livemode !== false || event.account || !invoiceEvents.includes(event.type)) return { status: 400, outcome: 'invalid_event_scope' };
  if (invoiceIdForEvent(event) !== invoiceId) return { status: 200, outcome: 'ignored_other_invoice', eventId: event.id };
  try {
    const response = await send(origin + '/api/stripe/webhook', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', 'Stripe-Signature': signature, 'x-vercel-trusted-oidc-idp-token': oidcToken },
      body,
    });
    return { status: response.status, outcome: response.ok ? 'forwarded' : 'target_rejected', eventId: event.id, type: event.type };
  } catch { return { status: 502, outcome: 'transport_failed', eventId: event.id, type: event.type }; }
}
