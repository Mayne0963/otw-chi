import Stripe from 'stripe';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { stagingDeliveryBookingAvailable } from '../staging-env.mjs';

export async function prepareBooking(env, deployment, report, check) {
  const normalized = { ...env, VERCEL_ENV: 'preview', VERCEL_URL: deployment.url, VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001' };
  check('leased_synthetic_booking_configured', stagingDeliveryBookingAvailable(normalized));
  const lat = env.OTW_DISPATCH_BASE_LAT?.trim(), lng = env.OTW_DISPATCH_BASE_LNG?.trim();
  check('server_routing_configuration_present', Boolean(env.HERE_API_KEY?.trim() && lat && lng && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180));
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover', maxNetworkRetries: 1 });
  const account = await stripe.accounts.retrieve();
  for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (endpoint.status === 'enabled') throw new Error('sandbox_has_enabled_webhook_destinations');
  }
  check('sandbox_has_no_enabled_callbacks', true);
  report.booking = { providerInterface: 'Stripe hosted card entry', chargesEnabled: account.charges_enabled };
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  try {
    const [identity] = await db.$queryRaw`SELECT current_database() AS name, current_user AS role`;
    check('booking_database_identity', identity.name === 'otw_synthetic_staging' && identity.role === 'otw_synthetic_runtime');
    return { db, stripe, normalized };
  } catch (error) { await db.$disconnect(); throw error; }
}

export async function runBooking({ state, page, origin, report, check }) {
  const { db, stripe, normalized } = state;
  const actor = await page.evaluate(async () => (await (await fetch('/api/auth/me', { cache: 'no-store' })).json()).user);
  check('booking_actor_is_synthetic_owner', actor?.email === report.fixtureEmail && /^qa-[\w-]+@example\.invalid$/i.test(actor.email));
  report.stage = 'booking_form';
  await page.goto(origin + '/order', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Pickup address', { exact: true }).waitFor();
  await page.waitForTimeout(1500);
  await page.getByLabel('Pickup address', { exact: true }).fill('Allen County Public Library Fort Wayne');
  await page.getByRole('button', { name: /Allen County Public Library.*Main/ }).first().click();
  await page.getByLabel('Dropoff address', { exact: true }).fill('Grand Wayne Convention Center');
  await page.getByRole('button', { name: /Grand Wayne/ }).first().click();
  await page.getByLabel('Service Type', { exact: true }).selectOption('STORE');
  await page.getByLabel('Delivery Timing', { exact: true }).selectOption('SCHEDULED');
  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  await page.getByLabel('Date', { exact: true }).fill(tomorrow);
  await page.getByLabel('Time', { exact: true }).fill('14:00');
  await page.getByLabel('How often do you need this service?', { exact: true }).selectOption('ONCE');
  await page.getByLabel('Notes (Optional)', { exact: true }).fill('Synthetic QA booking. No real fulfillment or dispatch.');
  check('booking_window_still_open', stagingDeliveryBookingAvailable(normalized));
  const created = page.waitForResponse(r => new URL(r.url()).pathname === '/api/requests' && r.request().method() === 'POST').catch(() => null);
  await page.getByRole('button', { name: 'Submit Delivery Request', exact: true }).click();
  const response = await created;
  const result = response ? await response.json() : null;
  report.booking.creation = { status: response?.status() ?? 'no_response', leadOnly: result?.leadOnly === true, hasId: typeof result?.id === 'string' };
  const knownErrors = ['Invalid request', 'Internal error', 'Road routing is unavailable. Please try again before booking.', 'Check each street address and include the city and postal code.', 'This scheduled window is full. Choose another time.', 'Scheduled booking availability could not be confirmed. Please try again.', 'A booking ID is required. Refresh the form.'];
  if (knownErrors.includes(result?.error)) report.booking.creation.reason = result.error;
  check('operational_test_booking_created', response?.status() === 200 && result?.leadOnly !== true && typeof result?.id === 'string');
  const requestId = result.id;
  report.booking.requestId = requestId;
  await page.waitForURL(origin + '/pay/' + requestId);
  const request = await db.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });
  const expectedCents = request.deliveryFeeCents;
  check('scheduled_owner_quote_saved', request.userId === actor.id && request.isScheduled && request.scheduledFor > new Date() && expectedCents >= 50 && request.assignedDriverId === null && request.paymentRequired && !request.deliveryFeePaid);
  report.booking.expectedCents = expectedCents;
  check('server_road_quote_preserved', request.quoteBreakdown?.tariff?.totalCents === expectedCents && request.quoteBreakdown?.road?.serviceMiles > 0 && request.estimatedMinutes > 0);
  const bookingReplay = await page.evaluate(async ({ payload, key }) => {
    const response = await fetch('/api/requests', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(payload) });
    const body = await response.json();
    return { status: response.status, id: body.id, leadOnly: body.leadOnly };
  }, { payload: response.request().postDataJSON(), key: response.request().headers()['idempotency-key'] });
  check('booking_replay_returns_saved_request', bookingReplay.status === 200 && bookingReplay.id === requestId && bookingReplay.leadOnly !== true);
  check('owner_has_one_booking', await db.deliveryRequest.count({ where: { userId: actor.id } }) === 1);
  check('test_environment_notice_visible', await page.getByRole('note').filter({ hasText: 'Test environment.' }).isVisible());
  check('checkout_window_still_open', stagingDeliveryBookingAvailable(normalized));
  report.stage = 'booking_checkout';
  const checkoutResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/stripe/delivery-checkout' && r.request().method() === 'POST').catch(() => null);
  await page.getByRole('button', { name: `Pay $${(expectedCents / 100).toFixed(2)} with Stripe`, exact: true }).click();
  check('checkout_created_from_visible_control', (await checkoutResponse)?.status() === 200);
  const bound = await db.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });
  const sessionId = bound.deliveryCheckoutSessionId;
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  check('test_checkout_bound_to_owner_and_quote', session.livemode === false && session.amount_total === expectedCents && session.currency === 'usd' && session.client_reference_id === requestId && session.metadata.userId === actor.id && session.success_url.startsWith(origin + '/requests/' + requestId + '?'));
  report.booking.sessionId = sessionId;
  await page.waitForURL(url => url.hostname === 'checkout.stripe.com' || url.hostname.endsWith('.checkout.stripe.com'), { timeout: 30000 });
  report.booking.checkoutOrigin = new URL(page.url()).origin;
  report.stage = 'hosted_test_card';
  const card = page.locator('input[name="cardNumber"]');
  await card.waitFor({ timeout: 20000 });
  check('hosted_test_card_form_visible', await card.isVisible());
  await card.fill('4242424242424242');
  await page.locator('input[name="cardExpiry"]').fill('1234');
  await page.locator('input[name="cardCvc"]').fill('123');
  for (const [name, value] of [['billingName', 'OTW Synthetic Test'], ['billingPostalCode', '46802']]) {
    const field = page.locator(`input[name="${name}"]`);
    if (await field.isVisible()) await field.fill(value);
  }
  check('payment_window_still_open', stagingDeliveryBookingAvailable(normalized));
  const pay = page.getByRole('button', { name: /^Pay(?:\s|\$|$)/ }).last();
  await pay.click();
  await page.waitForURL(url => url.origin === origin && url.pathname === '/requests/' + requestId, { timeout: 45000 });
  check('payment_returned_to_exact_preview', new URL(page.url()).origin === origin);
  await page.getByText('Payment confirmed. Dispatch is currently inactive for this service.', { exact: true }).waitFor({ timeout: 20000 });
  check('visible_payment_confirmation_without_dispatch', true);
  report.stage = 'payment_source_reconciliation';
  const paid = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
  check('provider_collected_exact_test_amount', paid.livemode === false && paid.status === 'complete' && paid.payment_status === 'paid' && paid.amount_total === expectedCents && typeof paid.payment_intent === 'object' && paid.payment_intent?.status === 'succeeded' && paid.payment_intent.amount_received === expectedCents);
  const chargeId = typeof paid.payment_intent.latest_charge === 'string' ? paid.payment_intent.latest_charge : paid.payment_intent.latest_charge?.id;
  const charge = await stripe.charges.retrieve(chargeId);
  check('test_charge_captured', charge.livemode === false && charge.paid && charge.captured && charge.amount_captured === expectedCents && charge.amount_refunded === 0);
  const receipts = () => db.paymentTransaction.findMany({ where: { userId: actor.id, orderId: requestId }, orderBy: { id: 'asc' } });
  const rows = await receipts();
  check('one_exact_owner_test_receipt', rows.length === 1 && rows[0].amountCents === expectedCents && rows[0].status === 'SUCCEEDED' && rows[0].provider === 'STRIPE' && rows[0].metadata?.livemode === false);
  for (let repeat = 0; repeat < 2; repeat++) {
    const status = await page.evaluate(async input => (await fetch('/api/stripe/delivery-verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })).status, { sessionId, requestId });
    check('repeat_payment_verification_accepted', status === 200);
  }
  const repeated = await receipts();
  check('repeats_preserve_one_receipt', repeated.length === 1 && repeated[0].id === rows[0].id && repeated[0].amountCents === expectedCents);
  const final = await db.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });
  check('test_request_paid_and_not_dispatched', final.deliveryFeePaid && !final.paymentRequired && final.assignedDriverId === null && final.status === 'REQUESTED');
  const membership = await db.membershipSubscription.findUnique({ where: { userId: actor.id } });
  check('one_time_payment_does_not_activate_membership', !membership || membership.status === 'INACTIVE');
  report.booking.receipt = { count: repeated.length, paidCents: expectedCents, capturedCents: charge.amount_captured, livemode: false };
}
