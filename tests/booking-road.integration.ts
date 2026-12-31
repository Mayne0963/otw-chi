import { createRecurringBookingSeries, cancelRecurringBookingSeries, recurringDates } from '@/lib/recurring-booking';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeEach, it, expect, vi } from 'vitest';
import { db } from './postgres';
import { POST as quote } from '@/app/api/delivery-requests/quote/route';
import { POST as submit } from '@/app/api/delivery-requests/submit/route';
import { POST as order } from '@/app/api/requests/route';
import { deliverBookingAcknowledgement } from '@/lib/booking-acknowledgement-outbox';
import { GET as drainAcknowledgements } from '@/app/api/cron/booking-acknowledgements/route';
import { createRequestAction } from '@/app/actions/request';
import { POST as draft } from '@/app/api/app/requests/route';
import { getPreliminaryProposals } from '@/lib/preliminary-proposals';
import { enableSyntheticBooking } from './synthetic-booking-env';
import { deliveryDispatchActive } from '@/lib/delivery-activation';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  notify: vi.fn(),
  email: vi.fn(),
  fetch: vi.fn(),
  walletConflict: null as 'P2002' | 'ADAPTER' | null,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  const client = db.$extends({
    query: {
      serviceMilesWallet: {
        async upsert({ args, query }) {
          if (mocks.walletConflict) {
            const conflict = mocks.walletConflict;
            mocks.walletConflict = null;
            if (conflict === 'ADAPTER') {
              const error = new Error('TransactionWriteConflict', { cause: { kind: 'TransactionWriteConflict' } });
              error.name = 'DriverAdapterError';
              throw error;
            }
            throw new Prisma.PrismaClientKnownRequestError('Synthetic wallet unique conflict', {
              code: 'P2002', clientVersion: 'test',
            });
          }
          return query(args);
        },
      },
    },
  });
  return { prisma: client, getPrisma: () => client };
});
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: mocks.auth }));
vi.mock('@/lib/auth/server', () => ({
  getNeonSession: mocks.auth,
  extractNeonAuthUserId: (u: { neonAuthId: string }) => u.neonAuthId,
}));
vi.mock('@/lib/otw-true', async (original) => ({
  ...(await original<typeof import('@/lib/otw-true')>()),
  syncOtwTrueEmployeeAccessForUser: async () => null,
}));
vi.mock('@/lib/services/zapier', () => ({ sendZapierWebhook: mocks.notify }));
vi.mock('@/lib/otw-slack', () => ({ canSendSlackOtwRequestAlerts: () => false }));
vi.mock('@/lib/email/transactional', async (original) => ({
  ...await original<typeof import('@/lib/email/transactional')>(),
  canSendTransactionalEmails: () => true,
  canEmailCustomers: () => true,
  sendTransactionalEmail: mocks.email,
}));

const post = (body: object, key: string = randomUUID()) =>
  new Request('http://localhost/test', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
// Inactive programs may acknowledge a request, never imply a confirmed booking.
function expectOnlyNonbindingReceipts(leadId: string) {
  expect(mocks.email).toHaveBeenCalled();
  for (const [message] of mocks.email.mock.calls) {
    expect(message.idempotencyKey).toBe(`lead-receipt-${leadId}`);
    expect(message.text).toContain('not a confirmed booking');
  }
}
const addresses = ['100 Pickup', '200 Stop', '300 Destination'];
const request = {
  pickup: addresses[0],
  dropoff: addresses[2],
  pickupLat: 0,
  pickupLng: 0,
  dropoffLat: 0,
  dropoffLng: 0,
  serviceType: 'FOOD',
  milesEstimate: 0.01,
  costEstimate: 1,
};
const memberInput = {
  pickupAddress: addresses[0],
  dropoffAddress: addresses[2],
  intermediateAddresses: [addresses[1]],
  numberOfStops: 2,
  serviceType: 'FOOD',
  scheduledStart: new Date(Date.now() + 3600000).toISOString(),
  travelMinutes: 1,
};
let userId: string;
async function member() {
  const plan = await db.membershipPlan.create({
    data: { name: randomUUID(), monthlyServiceMiles: 150, priorityLevel: 100 },
  });
  await db.membershipSubscription.create({ data: { userId, planId: plan.id } });
  return plan;
}
async function getQuote() {
  await member();
  const response = await quote(post(memberInput));
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.travelMinutes).toBe(24);
  expect(data.routeAddresses).toEqual(addresses.map((a) => a + ', IN'));
  return {
    ...memberInput,
    quoteToken: data.quoteToken,
    travelMinutes: data.travelMinutes,
    isScheduled: true,
  };
}

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.email.mockResolvedValue('fixture-provider-message');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('HERE_API_KEY', 'fixture-only');
  vi.stubEnv('SERVICE_MILES_QUOTE_SECRET', 'fixture-only');
  vi.stubEnv('OTW_DISPATCH_BASE_LAT', '41');
  vi.stubEnv('OTW_DISPATCH_BASE_LNG', '-85');
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', undefined);
  vi.stubEnv('OTW_ROADSIDE_OPERATIONS_ACTIVE', undefined);
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.fetch.mockImplementation(async (input: URL | string) => {
    const url = new URL(input);
    const q = url.searchParams.get('q');
    if (q) {
      const normalized = q.replace(/, IN$/, '');
      const index = addresses.indexOf(normalized);
      return Response.json({
        items:
          index === -1
            ? []
            : [
                {
                  position: { lat: 42 + index, lng: -85 },
                  resultType: 'houseNumber',
                  scoring: { queryScore: 1 },
                  address: { label: normalized + ', IN' },
                },
              ],
      });
    }
    const legs = url.searchParams.getAll('via').length + 1;
    return Response.json({
      routes: [
        {
          sections: Array.from({ length: legs }, () => ({
            summary: { length: 8046.72, duration: 720 },
          })),
        },
      ],
    });
  });
  const neonAuthId = randomUUID();
  const user = await db.user.create({
    data: {
      neonAuthId,
      email: neonAuthId + '@example.invalid',
      serviceMilesWallet: { create: { balanceMiles: 150 } },
    },
  });
  userId = user.id;
  mocks.auth.mockResolvedValue(user);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await db.$disconnect();
});

it('stores a server-priced road quote despite false browser miles, amounts and coordinates', async () => {
  const response = await order(post(request));
  expect(response.status).toBe(200);
  const data = await response.json();
  const saved = await db.deliveryRequest.findUniqueOrThrow({ where: { id: data.id } });
  expect(saved).toMatchObject({
    userId,
    deliveryFeeCents: 1098,
    deliveryFeePaid: false,
    pickupAddress: '100 Pickup, IN',
    serviceMilesFinal: 5,
    quoteBreakdown: {
      road: {
        serviceMiles: 5,
        repositionMiles: 10,
        travelMinutes: 12,
        positioning: { seconds: 720 },
        repositioning: { seconds: 720 },
      },
      tariff: { totalCents: 1098 },
    },
  });
  expect(JSON.stringify(saved.quoteBreakdown)).not.toContain('fixture-only');
});

it('books one synthetic scheduled request with normal pricing and replay while dispatch and notifications remain off', async () => {
  enableSyntheticBooking();
  const user = await db.user.update({ where: { id: userId }, data: { email: 'qa-' + randomUUID() + '@example.invalid' } });
  mocks.auth.mockResolvedValue(user);
  const key = randomUUID();
  const body = { ...request, isScheduled: true, scheduledFor: new Date(Date.now() + 7200000).toISOString() };
  const responses = await Promise.all([order(post(body, key)), order(post(body, key))]);
  expect(responses.map(response => response.status)).toEqual([200, 200]);
  const results = await Promise.all(responses.map(response => response.json()));
  expect(results[0].id).toBe(results[1].id);
  const saved = await db.deliveryRequest.findUniqueOrThrow({ where: { id: results[0].id } });
  expect(saved).toMatchObject({ userId, status: 'REQUESTED', isScheduled: true, assignedDriverId: null, deliveryFeeCents: 1098, deliveryFeePaid: false });
  expect(deliveryDispatchActive(saved)).toBe(false);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(1);
  expect(await db.paymentTransaction.count({ where: { userId } })).toBe(0);
  expect(await db.bookingAcknowledgement.count({ where: { requestId: saved.id } })).toBe(0);
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.email).not.toHaveBeenCalled();
  vi.stubEnv('OTW_STAGING_DELIVERY_BOOKING_UNTIL', new Date(Date.now() - 1000).toISOString());
  expect(await (await order(post(body, key))).json()).toMatchObject({ id: saved.id, replayed: true });
  expect((await order(post({ ...body, notes: 'changed after hold' }, key))).status).toBe(409);
  expect(await db.otwLead.count({ where: { email: user.email } })).toBe(0);
  expect((await (await order(post(body))).json()).leadOnly).toBe(true);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(1);
});

it('keeps non-synthetic accounts in planning-only mode under synthetic booking configuration', async () => {
  enableSyntheticBooking();
  const response = await order(post(request));
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ leadOnly: true, paymentRequired: false });
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});

it('keeps signed member booking available for a synthetic owner without enabling dispatch', async () => {
  enableSyntheticBooking();
  const user = await db.user.update({ where: { id: userId }, data: { email: 'qa-' + randomUUID() + '@example.invalid' } });
  mocks.auth.mockResolvedValue(user);
  const body = await getQuote();
  const response = await submit(post({ ...body, scheduledFor: body.scheduledStart }));
  expect(response.status).toBe(201);
  const saved = await db.deliveryRequest.findFirstOrThrow({ where: { userId } });
  expect(saved).toMatchObject({ assignedDriverId: null });
  expect(deliveryDispatchActive(saved)).toBe(false);
});

it('supports synthetic first-party form and draft paths while preserving their normal pricing and draft state', async () => {
  enableSyntheticBooking();
  const user = await db.user.update({ where: { id: userId }, data: { email: 'qa-' + randomUUID() + '@example.invalid' } });
  mocks.auth.mockResolvedValue(user);
  const form = new FormData();
  form.set('bookingId', randomUUID()); form.set('pickup', request.pickup); form.set('dropoff', request.dropoff);
  form.set('miles', '0.01'); form.set('serviceType', 'FOOD');
  await createRequestAction(form);
  expect(await db.deliveryRequest.findFirstOrThrow({ where: { userId } })).toMatchObject({ deliveryFeeCents: 1098, assignedDriverId: null });
  const response = await draft(post(request));
  expect(response.status).toBe(201);
  expect((await response.json()).request).toMatchObject({ status: 'DRAFT', assignedDriverId: null });
  expect(mocks.notify).not.toHaveBeenCalled();
  expect((await draft(post({ ...request, serviceType: 'RIDE' }))).status).toBe(400);
  expect(await db.deliveryRequest.count({ where: { userId, serviceType: 'RIDE' } })).toBe(0);
});
it('uses the same road tariff for the server form action', async () => {
  const form = new FormData();
  form.set('bookingId', randomUUID());
  form.set('pickup', request.pickup);
  form.set('dropoff', request.dropoff);
  form.set('miles', '0.01');
  await createRequestAction(form);
  expect(await db.deliveryRequest.findFirstOrThrow({ where: { userId } })).toMatchObject({
    deliveryFeeCents: 1098,
    quoteBreakdown: { road: { serviceMiles: 5 } },
  });
});
it('rejects unroutable requests before creating an order or sending messages', async () => {
  expect((await order(post({ ...request, pickup: 'Not a place' }))).status).toBe(422);
  mocks.fetch.mockRejectedValue(new Error('fixture-only'));
  const response = await order(post(request));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('fixture-only');
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.email).not.toHaveBeenCalled();
});
it('snapshots configured planning assumptions without creating an operational booking', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('OTW_PROFIT_CONFIG_JSON', JSON.stringify({ laborCentsPerHour: 4000, targetMargin: 0.3 }));
  const response = await order(post(request));
  expect(response.status).toBe(201);
  const result = await response.json();
  expect(result).toMatchObject({ leadOnly: true, paymentRequired: false });
  const saved = await db.otwLead.findUniqueOrThrow({ where: { id: result.id } });
  expect(saved.qualificationSource).toBe('AUTHENTICATED_BOOKING_V1');
  const metadata = saved.metadata as { profitEstimate: { config: { laborCentsPerHour: number; targetMargin: number }; priceCents: number } };
  expect(metadata.profitEstimate.config).toMatchObject({ laborCentsPerHour: 4000, targetMargin: 0.3 });
  expect(metadata.profitEstimate.priceCents).toBe(result.estimatedPriceCents);
  vi.stubEnv('OTW_PROFIT_CONFIG_JSON', '{"minimumCents":100000}');
  const replay = await order(post(request));
  expect(await replay.json()).toMatchObject({ id: result.id, estimatedPriceCents: result.estimatedPriceCents });
  const retained = await db.otwLead.findUniqueOrThrow({ where: { id: result.id } });
  const planning = (metadata: unknown) => ({ ...(metadata as Record<string, unknown>), notification: undefined });
  expect(planning(retained.metadata)).toEqual(planning(saved.metadata));
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(await db.paymentTransaction.count({ where: { userId } })).toBe(0);
});

it('automatically prepares one owner-visible recurring business proposal and preserves its snapshot on retries', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  const payload = { ...request, customerType: 'BUSINESS', businessName: 'Synthetic business', frequency: 'WEEKLY' };
  const responses = await Promise.all([order(post(payload)), order(post(payload))]);
  expect(responses.map(r => r.status)).toEqual([201, 201]);
  const [first, second] = await Promise.all(responses.map(r => r.json()));
  expect(first).toMatchObject({ leadOnly: true, proposalAvailable: true, paymentRequired: false });
  expect(second.id).toBe(first.id);
  const proposals = await getPreliminaryProposals(userId);
  expect(proposals).toHaveLength(1);
  expect(proposals[0]).toMatchObject({ id: first.id, version: 1, request: { frequency: 'WEEKLY', pickup: request.pickup } });
  expect(proposals[0].text).toContain('nonbinding');
  expect(proposals[0].text).toContain('No payment is requested');
  await db.otwLead.create({ data: {
    email: randomUUID() + '@example.invalid', interestType: 'BUSINESS_ACCOUNT', sourcePage: '/order',
    metadata: { userId, preliminaryProposal: proposals[0] },
  } });
  expect(await getPreliminaryProposals(userId)).toEqual(proposals);
  expect(await getPreliminaryProposals(randomUUID())).toEqual([]);
  vi.stubEnv('OTW_PROFIT_CONFIG_JSON', '{"minimumCents":100000}');
  await order(post(payload));
  expect(await getPreliminaryProposals(userId)).toEqual(proposals);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(await db.paymentTransaction.count({ where: { userId } })).toBe(0);
  expectOnlyNonbindingReceipts(first.id);
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('does not reuse legacy unverified lead metadata when preparing a proposal', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  const payload = { ...request, customerType: 'BUSINESS', frequency: 'WEEKLY' };
  const first = await (await order(post(payload))).json();
  await db.otwLead.update({ where: { id: first.id }, data: { qualificationSource: null } });
  const replacement = await (await order(post(payload))).json();
  expect(replacement.id).not.toBe(first.id);
  expect(await getPreliminaryProposals(userId)).toMatchObject([{ id: replacement.id }]);
});

it.each([
  { customerType: 'PERSONAL', frequency: 'WEEKLY' },
  { customerType: 'BUSINESS', frequency: 'ONCE' },
])('does not create recurring proposals for $customerType $frequency requests', async fields => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  const response = await order(post({ ...request, ...fields }));
  expect(await response.json()).toMatchObject({ proposalAvailable: false });
  expect(await getPreliminaryProposals(userId)).toEqual([]);
});

it('rejects invalid planning configuration before saving a misleading lead', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('OTW_PROFIT_CONFIG_JSON', '{"targetMargin":1}');
  expect((await order(post(request))).status).toBe(500);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(await db.otwLead.count({ where: { email: user.email } })).toBe(0);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});

it('keeps inactive planning nonbinding when routing is unavailable', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('HERE_API_KEY', '');
  const response = await order(post({ ...request, pickupLat: 42, dropoffLat: 43 }));
  expect(await response.json()).toMatchObject({ leadOnly: true, paymentRequired: false });
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.notify).not.toHaveBeenCalled();
});
it.each([
  { serviceType: 'RIDE', program: 'PASSENGER', benefit: 'COMMUTE_RIDE' },
  { serviceType: 'CONCIERGE', program: 'ROADSIDE', benefit: 'ROADSIDE_ASSIST' },
] as const)('keeps inactive $program operations nonbinding across entry points', async ({ serviceType, program, benefit }) => {
  const input = await getQuote();
  mocks.fetch.mockClear();
  const requestFields = { serviceType, otwTrueBenefitType: benefit };
  expect((await quote(post({ ...memberInput, ...requestFields }))).status).toBe(503);
  expect((await submit(post({ ...input, ...requestFields }))).status).toBe(503);
  const form = new FormData();
  for (const [key, value] of Object.entries(requestFields)) form.set(key, value);
  await expect(createRequestAction(form)).rejects.toThrow('Operational booking unavailable');

  const leadBody = { ...request, ...requestFields };
  const response = await order(post(leadBody));
  expect(response.status).toBe(201);
  const lead = await response.json();
  expect(lead).toMatchObject({ leadOnly: true, paymentRequired: false, estimatedPriceCents: null });
  const replay = await order(post(leadBody));
  expect(await replay.json()).toMatchObject({ id: lead.id, leadOnly: true });
  expect(await db.otwLead.findUnique({ where: { id: lead.id } })).toMatchObject({
    metadata: { deliveryProgram: program, otwTrueBenefitType: benefit, bookingStatus: 'PENDING_CONFIRMATION' },
  });
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expectOnlyNonbindingReceipts(lead.id);
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('records an overnight ride with its return trip and tells the owner every detail', async () => {
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', 'owner@example.invalid');
  const body = { ...request, serviceType: 'RIDE', isScheduled: true,
    scheduledFor: '2027-03-13T23:15:00.000Z', returnFor: '2027-03-14T11:30:00.000Z' };
  expect((await order(post({ ...body, returnFor: body.scheduledFor }))).status).toBe(400);
  const response = await order(post(body));
  expect(response.status).toBe(201);
  const { id, leadOnly } = await response.json();
  expect(leadOnly).toBe(true);
  const owner = mocks.email.mock.calls.map(([message]) => message).find(message => message.idempotencyKey === `lead-owner-${id}`);
  expect(owner).toMatchObject({ toEmail: 'owner@example.invalid', subject: 'New OTW service request' });
  // Shift starts Saturday evening; the return is Sunday morning after the clocks change.
  expect(owner.text).toContain('Saturday, March 13, 2027 at 6:15 PM');
  expect(owner.text).toContain('Sunday, March 14, 2027 at 7:30 AM');
  expect(owner.text).toContain(request.pickup);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});

it('refuses to drop a requested return trip from an operational booking', async () => {
  expect((await order(post({ ...request, returnFor: new Date(Date.now() + 86_400_000).toISOString() }))).status).toBe(400);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});

it('blocks the legacy draft endpoint when operations are off', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  expect((await draft(post(request))).status).toBe(503);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});

it('binds the quote to stops, schedule, duration, actor and benefit', async () => {
  const input = await getQuote();
  // Exercise quote binding even when passenger operations are enabled in this test.
  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', 'true');
  for (const change of [
    { travelMinutes: 1 },
    { pickupAddress: '999 Other' },
    { intermediateAddresses: ['999 Other'] },
    { scheduledFor: new Date(Date.now() + 7200000).toISOString() },
    { otwTrueBenefitType: 'COMMUTE_RIDE' },
    { quoteToken: undefined },
    { quoteToken: 'invalid-signature' },
  ]) {
    expect([400, 409]).toContain((await submit(post({ ...input, ...change }))).status);
  }
  mocks.auth.mockResolvedValue({ id: randomUUID(), email: 'other@example.invalid' });
  expect((await submit(post(input))).status).toBe(403);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(mocks.email).not.toHaveBeenCalled();
});
it('prevents changed plan terms from silently altering a signed quote', async () => {
  const input = await getQuote();
  const sub = await db.membershipSubscription.findUniqueOrThrow({ where: { userId } });
  await db.membershipPlan.update({
    where: { id: sub.planId! },
    data: { advanceDiscountMax: 8, updatedAt: new Date(Date.now() + 5000) },
  });
  expect((await submit(post(input))).status).toBe(409);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});
it('serializes repeated acceptance of one quote and sends one acknowledgement', async () => {
  const input = await getQuote();
  const urls = mocks.fetch.mock.calls.map(([url]) => new URL(url));
  expect(urls.find((url) => url.searchParams.has('via'))?.searchParams.getAll('via')).toEqual([
    '43,-85',
  ]);
  const responses = await Promise.all(
    [1, 2, 3].map(() => submit(post({ ...input, idempotencyKey: randomUUID() }))),
  );
  const bodies = await Promise.all(responses.map((r) => r.json()));
  expect(bodies).toEqual(Array(3).fill(expect.objectContaining({ id: expect.any(String) })));
  expect(new Set(bodies.map((b) => b.id)).size).toBe(1);
  const rows = await db.deliveryRequest.findMany({ where: { userId } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    scheduledFor: new Date(input.scheduledStart),
    quoteBreakdown: { road: { travelMinutes: 24, serviceMiles: 10 } },
  });
  const wallet = await db.serviceMilesWallet.findUniqueOrThrow({ where: { userId } });
  expect(wallet.balanceMiles).toBe(150 - rows[0].serviceMilesFinal!);
  expect(await db.serviceMilesLedger.count({ where: { walletId: wallet.id } })).toBe(1);
  expect(mocks.email).toHaveBeenCalledTimes(1);
});
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: (fn: unknown) => fn,
}));

it.each(['P2002', 'ADAPTER'] as const)('recovers a %s conflict before the booking row exists', async (conflict) => {
  await member();
  mocks.walletConflict = conflict;
  try {
    const key = randomUUID();
    const response = await order(post(request, key));
    expect(response.status).toBe(200);
    const booking = await response.json();
    expect(booking.id).toEqual(expect.any(String));
    expect(mocks.walletConflict).toBeNull();
    expect(await db.deliveryRequest.count({ where: { userId } })).toBe(1);
    expect(mocks.email).toHaveBeenCalledTimes(1);
  } finally {
    mocks.walletConflict = null;
  }
});

it.each([true, false])(
  'recovers concurrent standard orders once with membership %s',
  async (hasPlan) => {
    if (hasPlan) await member();
    const key = randomUUID();
    const body = {
      ...request,
      orderReference: 'fixture-order',
      pickupInstructions: 'Use side entrance',
    };
    const results = await Promise.all(Array.from({ length: 3 }, () => order(post(body, key))));
    const payloads = await Promise.all(results.map((r) => r.json()));
    expect(payloads).toEqual(Array(3).fill(expect.objectContaining({ id: expect.any(String) })));
    expect(new Set(payloads.map((p) => p.id)).size).toBe(1);
    const rows = await db.deliveryRequest.findMany({ where: { userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orderReference: 'fixture-order',
      pickupInstructions: 'Use side entrance',
    });
    mocks.fetch.mockClear();
    expect(await (await order(post(body, key))).json()).toMatchObject({
      id: rows[0].id,
      replayed: true,
    });
    expect((await order(post({ ...body, notes: 'Changed request' }, key))).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.email).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: rows[0].id } })).toBe(
      hasPlan ? 1 : 0,
    );
  },
);

it('deduplicates form submissions and rewards', async () => {
  const form = new FormData();
  form.set('bookingId', randomUUID());
  form.set('pickup', request.pickup);
  form.set('dropoff', request.dropoff);
  await Promise.all([createRequestAction(form), createRequestAction(form)]);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(1);
  expect(await db.nipTransaction.count({ where: { userId } })).toBe(1);
  expect(mocks.notify).toHaveBeenCalledTimes(1);
});

it('rejects an incomplete multi-stop route instead of pricing only the first section', async () => {
  await member();
  const provider = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementation(async (input) => {
    if (new URL(input).searchParams.has('via'))
      return Response.json({
        routes: [{ sections: [{ summary: { length: 100, duration: 60 } }] }],
      });
    return provider(input);
  });
  expect((await quote(post(memberInput))).status).toBe(503);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
});


it('retains failed acknowledgements and retries the same payload once on concurrent workers', async () => {
  mocks.email.mockRejectedValueOnce(new Error('Synthetic provider timeout'));
  const response = await order(post(request));
  const { id } = await response.json();
  expect(id).toEqual(expect.any(String));
  const job = await db.bookingAcknowledgement.findUniqueOrThrow({ where: { requestId: id } });
  expect(job).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'transport_error' });

  await db.bookingAcknowledgement.update({
    where: { requestId: id }, data: { availableAt: new Date(Date.now() - 1000) },
  });
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret');
  const run = () => drainAcknowledgements(new Request('http://localhost/cron', {
    headers: { authorization: 'Bearer synthetic-cron-secret' },
  }));
  const drains = await Promise.all([run(), run()]);
  expect(drains.map((reply) => reply.status)).toEqual([200, 200]);
  // The same daily job also retries inquiry emails, so look only at this booking.
  const attempts = mocks.email.mock.calls.filter(([message]) => message.idempotencyKey === `booking-acknowledgement/${id}`);
  expect(attempts).toHaveLength(2);
  expect(attempts[1][0]).toEqual(attempts[0][0]);
  expect(await db.bookingAcknowledgement.findUnique({ where: { requestId: id } })).toMatchObject({
    status: 'SENT', attempts: 2, providerMessageId: 'fixture-provider-message', payload: {},
  });
});

it('does not send a message after the provider retry window or authorize an anonymous drain', async () => {
  mocks.email.mockRejectedValueOnce(new Error('Synthetic provider timeout'));
  const response = await order(post(request));
  const { id } = await response.json();
  const job = await db.bookingAcknowledgement.findUniqueOrThrow({ where: { requestId: id } });
  const overdue = new Date(job.firstAttemptAt!.getTime() + 24 * 60 * 60 * 1000);
  await deliverBookingAcknowledgement(id, overdue);
  expect(mocks.email).toHaveBeenCalledTimes(1);
  expect(await db.bookingAcknowledgement.findUnique({ where: { requestId: id } })).toMatchObject({
    status: 'REVIEW', attempts: 1, lastError: 'retry_window_closed', payload: {},
  });
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret');
  expect((await drainAcknowledgements(new Request('http://localhost/cron'))).status).toBe(401);
});

it('preserves the local recurrence time across daylight saving and rejects nonexistent times', () => {
  expect(recurringDates('2027-03-07T10:00', 'America/Indiana/Indianapolis', 7, 2)?.map((date) => date.toISOString()))
    .toEqual(['2027-03-07T15:00:00.000Z', '2027-03-14T14:00:00.000Z']);
  expect(recurringDates('2027-03-14T02:30', 'America/Indiana/Indianapolis', 7, 2)).toBeNull();
});

it('saves a series without operational side effects and confirms one occurrence once', async () => {
  const quoted = await getQuote();
  const sourceResponse = await submit(post(quoted));
  expect(sourceResponse.status).toBe(201);
  const source = await sourceResponse.json();
  const input = {
    sourceRequestId: source.id, idempotencyKey: randomUUID(), timeZone: 'UTC', cadence: 'DAILY', count: 2,
    firstLocalTime: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
  };
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  expect(await Promise.all([createRecurringBookingSeries(userId, input), createRecurringBookingSeries(userId, input)]))
    .toEqual(['saved', 'saved']);
  expect(await createRecurringBookingSeries(userId, { ...input, count: 3 })).toBe('conflict');
  expect(await createRecurringBookingSeries('different-owner', input)).toBe('unavailable');
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(1);
  const series = await db.recurringBookingSeries.findFirstOrThrow({
    where: { userId }, include: { occurrences: { orderBy: { scheduledAt: 'asc' } } },
  });
  expect(series.occurrences).toHaveLength(2);
  expect(await cancelRecurringBookingSeries('different-owner', series.id)).toBe('unavailable');

  async function quoteVisit(index: number) {
    const visit = series.occurrences[index];
    const fields = {
      ...memberInput, pickupAddress: series.addresses[0], intermediateAddresses: series.addresses.slice(1, -1),
      dropoffAddress: series.addresses.at(-1), scheduledStart: visit.scheduledAt.toISOString(),
    };
    const response = await quote(post(fields));
    expect(response.status).toBe(200);
    const result = await response.json();
    return { ...fields, quoteToken: result.quoteToken, travelMinutes: result.travelMinutes,
      recurringOccurrenceId: visit.id, isScheduled: true };
  }
  const visit = await quoteVisit(0);
  expect((await submit(post(visit))).status).toBe(503);
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  expect((await submit(post({ ...quoted, recurringOccurrenceId: visit.recurringOccurrenceId }))).status).toBe(409);
  const responses = await Promise.all([submit(post(visit)), submit(post(visit)), submit(post(visit))]);
  expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
  const ids = await Promise.all(responses.map(async (response) => (await response.json()).id));
  expect(new Set(ids).size).toBe(1);
  expect(await db.recurringBookingOccurrence.findUnique({ where: { id: visit.recurringOccurrenceId } }))
    .toMatchObject({ deliveryRequestId: ids[0] });
  const remaining = await quoteVisit(1);
  expect(await cancelRecurringBookingSeries(userId, series.id)).toBe('canceled');
  expect((await submit(post(remaining))).status).toBe(409);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(2);
});

it('shares scheduled capacity across simultaneous fee bookings and member quotes, then releases it on cancellation', async () => {
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '1');
  const scheduledFor = new Date(Date.UTC(2040, 0, 1 + await db.user.count())).toISOString();
  const body = { ...request, scheduledFor, isScheduled: true };
  const firstKey = randomUUID();
  const secondKey = randomUUID();
  const replies = await Promise.all([order(post(body, firstKey)), order(post(body, secondKey))]);
  expect(replies.map((response) => response.status).sort()).toEqual([200, 409]);
  const winnerIndex = replies.findIndex((response) => response.status === 200);
  const id = (await replies[winnerIndex].json()).id;
  expect((await order(post(body, [firstKey, secondKey][winnerIndex]))).status).toBe(200);
  expect(await db.deliveryRequest.count({ where: { userId, isScheduled: true } })).toBe(1);
  expect(mocks.notify).toHaveBeenCalledTimes(1);

  await member();
  const memberFields = { ...memberInput, scheduledStart: scheduledFor };
  const response = await quote(post(memberFields));
  expect(response.status).toBe(200);
  const fresh = await response.json();
  const memberBooking = { ...memberFields, quoteToken: fresh.quoteToken, travelMinutes: fresh.travelMinutes, isScheduled: true };
  expect((await submit(post(memberBooking))).status).toBe(409);
  await db.deliveryRequest.update({ where: { id }, data: { status: 'CANCELED' } });
  const booked = await Promise.all([submit(post(memberBooking)), submit(post(memberBooking))]);
  expect(booked.map((response) => response.status), await Promise.all(booked.map((r) => r.clone().text())).then(JSON.stringify)).toEqual([201, 201]);
  expect(await db.deliveryRequest.count({ where: { userId, isScheduled: true, status: 'REQUESTED' } })).toBe(1);
});


it('serializes competing member quotes into one scheduled booking at the capacity limit', async () => {
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '1');
  await member();
  const fields = { ...memberInput, scheduledStart: new Date(Date.UTC(2060, 0, 1 + await db.user.count())).toISOString() };
  const quotes = await Promise.all([quote(post(fields)), quote(post(fields))]);
  expect(quotes.map(({ status }) => status)).toEqual([200, 200]);
  const inputs = await Promise.all(quotes.map(async (res) => {
    const priced = await res.json();
    return { ...fields, quoteToken: priced.quoteToken, travelMinutes: priced.travelMinutes, isScheduled: true };
  }));
  const results = await Promise.all(inputs.map((input) => submit(post(input))));
  expect(results.map(({ status }) => status).sort(), await Promise.all(results.map((r) => r.clone().text())).then(JSON.stringify)).toEqual([201, 409]);
  expect(await db.deliveryRequest.count({ where: { userId, isScheduled: true } })).toBe(1);
});

it('uses continuous roster coverage and counts each driver once across concurrent scheduled bookings', async () => {
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '');
  vi.stubEnv('OTW_SCHEDULED_ROSTER_CAPACITY_REQUIRED', 'true');
  const scheduledFor = new Date(Date.UTC(2080, 0, 1 + await db.user.count()));
  const body = { ...request, scheduledFor: scheduledFor.toISOString(), isScheduled: true };
  const firstKey = randomUUID();
  const secondKey = randomUUID();
  const thirdKey = randomUUID();
  const minutes = (offset: number) => new Date(scheduledFor.getTime() + offset * 60_000);
  const createDriver = async () => {
    const id = randomUUID();
    return db.driverProfile.create({
      data: { user: { create: { email: id + '@example.invalid', neonAuthId: id, role: 'DRIVER' } } },
    });
  };
  const add = (driverId: string, start: number, end: number, withdrawnAt?: Date) =>
    db.driverAvailabilityWindow.create({
      data: {
        driverId, startsAt: minutes(start), endsAt: minutes(end), createdByUserId: userId,
        withdrawnAt, withdrawnByUserId: withdrawnAt ? userId : undefined,
      },
    });

  expect((await order(post(body, firstKey))).status).toBe(409);
  const driver = await createDriver();
  await add(driver.id, -120, 5);
  await add(driver.id, 7, 120);
  await add(driver.id, 5, 7, new Date());
  expect((await order(post(body, firstKey))).status).toBe(409);
  expect(await db.deliveryRequest.count({ where: { userId } })).toBe(0);
  expect(mocks.notify).not.toHaveBeenCalled();

  await add(driver.id, 5, 7);
  await add(driver.id, -90, 0);
  const results = await Promise.all([order(post(body, firstKey)), order(post(body, secondKey))]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  const winningKey = results[0].status === 200 ? firstKey : secondKey;
  expect((await order(post(body, winningKey))).status).toBe(200);
  expect(mocks.notify).toHaveBeenCalledTimes(1);

  const second = await createDriver();
  await add(second.id, -120, 120);
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '1');
  expect((await order(post(body, thirdKey))).status).toBe(409);
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '2');
  expect((await order(post(body, thirdKey))).status).toBe(200);
  expect(await db.deliveryRequest.count({ where: { userId, isScheduled: true } })).toBe(2);
  expect(mocks.notify).toHaveBeenCalledTimes(2);
});

it('reserves a possible driver for each staggered booking across a longer proposed service', async () => {
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '');
  vi.stubEnv('OTW_SCHEDULED_ROSTER_CAPACITY_REQUIRED', 'true');
  const clock = Date.UTC(2090, 0, 1 + await db.user.count());
  const minutes = (offset: number) => new Date(clock + offset * 60_000);
  await Promise.all([0, 1].map(async () => {
    const id = randomUUID();
    await db.driverProfile.create({
      data: {
        user: { create: { email: id + '@example.invalid', neonAuthId: id, role: 'DRIVER' } },
        availabilityWindows: { create: { startsAt: minutes(-120), endsAt: minutes(120), createdByUserId: userId } },
      },
    });
  }));
  for (const [start, end] of [[-45, -15], [5, 35]]) {
    await db.deliveryRequest.create({
      data: {
        userId, pickupAddress: 'Fixture', dropoffAddress: 'Destination',
        status: 'REQUESTED', serviceType: 'FOOD', isScheduled: true,
        dispatchAt: minutes(start), scheduledFor: minutes(start), scheduleWindowMinutes: end - start,
      },
    });
  }
  const body = { ...request, scheduledFor: minutes(0).toISOString(), isScheduled: true };
  expect((await order(post(body, randomUUID()))).status).toBe(409);
  expect(mocks.notify).not.toHaveBeenCalled();
});
