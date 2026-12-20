import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/membership/business-invoice-request/route';
import { preparePreliminaryProposal, getPreliminaryProposals } from '@/lib/preliminary-proposals';
import { publishBusinessAgreement, acceptBusinessAgreement } from '@/lib/business-membership-agreement';
import { db } from './postgres';

const { auth, validate } = vi.hoisted(() => ({ auth: vi.fn(), validate: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), cache: (fn: unknown) => fn }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: auth }));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@/lib/geocoding', () => ({ validateAddress: validate }));
beforeEach(() => {
  vi.clearAllMocks();
  validate.mockResolvedValue({ formattedAddress: 'Server-verified synthetic address' });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

async function fixture() {
  const nonce = randomUUID();
  const owner = await db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
  auth.mockResolvedValue(owner);
  const proposal = preparePreliminaryProposal({
    customerType: 'BUSINESS', name: 'Synthetic business', forecastCents: 10821,
    requiresQuoteReview: true, recommendation: 'BUSINESS_CONTRACT_REVIEW',
    request: { pickup: 'Synthetic pickup', dropoff: 'Synthetic destination', frequency: 'WEEKLY', scheduledFor: null },
  });
  const lead = await db.otwLead.create({ data: {
    email: owner.email, interestType: 'BUSINESS_ACCOUNT', qualificationSource: 'AUTHENTICATED_BOOKING_V1',
    metadata: { userId: owner.id, preliminaryProposal: proposal },
  } });
  const body = {
    sourceLeadId: lead.id, planName: 'OTW BUSINESS CORE', businessLegalName: 'Synthetic business', employeeCount: '5',
    primaryBusinessStreetAddress: '900 Library Plaza', primaryBusinessCity: 'Fort Wayne', primaryBusinessStateProvince: 'IN',
    primaryBusinessPostalCode: '46802', primaryBusinessCountry: 'US', industryType: 'OTHER',
    primaryContactFullName: 'Synthetic contact', primaryContactEmail: owner.email, primaryContactPhone: '2605550100',
  };
  const send = (changes = {}, headers = {}) => POST(new Request('http://localhost/api/membership/business-invoice-request', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ ...body, ...changes }),
  }));
  return { owner, lead, body, send };
}

it('links one pending review request under concurrency and replays without the address provider', async () => {
  const f = await fixture();
  const responses = await Promise.all([f.send(), f.send()]);
  expect(responses.map(r => r.status)).toEqual([200, 200]);
  const [first, second] = await Promise.all(responses.map(r => r.json()));
  expect(first.invoiceRequest.id).toBe(second.invoiceRequest.id);
  const saved = await db.businessMembershipInvoiceRequest.findUniqueOrThrow({ where: { sourceLeadId: f.lead.id } });
  expect(saved).toMatchObject({ userId: f.owner.id, status: 'PENDING', stripeInvoiceId: null, invoiceWorkflowType: null, validatedAddress: 'Server-verified synthetic address' });
  expect((await getPreliminaryProposals(f.owner.id))[0].invoiceReview).toMatchObject({ id: saved.id, status: 'PENDING', planName: 'OTW BUSINESS CORE' });
  validate.mockReset().mockRejectedValue(new Error('Provider unavailable'));
  expect((await (await f.send()).json()).invoiceRequest.id).toBe(saved.id);
  expect(validate).not.toHaveBeenCalled();
  expect((await f.send({ planName: 'OTW BUSINESS PRO' })).status).toBe(409);
  expect(await db.businessMembershipInvoiceRequest.count({ where: { sourceLeadId: f.lead.id } })).toBe(1);
  expect(await db.paymentTransaction.count({ where: { userId: f.owner.id } })).toBe(0);
  expect(await db.membershipSubscription.count({ where: { userId: f.owner.id } })).toBe(0);
});

it('rejects anonymous, other-account and unqualified source links before provider work', async () => {
  const f = await fixture();
  auth.mockResolvedValueOnce(null);
  expect((await f.send()).status).toBe(401);
  auth.mockResolvedValueOnce({ id: randomUUID() });
  expect((await f.send()).status).toBe(404);
  await db.otwLead.update({ where: { id: f.lead.id }, data: { qualificationSource: null } });
  expect((await f.send()).status).toBe(404);
  expect(validate).not.toHaveBeenCalled();
  expect(await db.businessMembershipInvoiceRequest.count({ where: { sourceLeadId: f.lead.id } })).toBe(0);
});

it('does not trust a browser-selected address or accept cross-site writes', async () => {
  const f = await fixture();
  expect((await f.send({}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  validate.mockResolvedValue(null);
  expect((await f.send({ selectedBusinessAddress: {
    formattedAddress: 'Forged address', streetAddress: f.body.primaryBusinessStreetAddress,
    city: f.body.primaryBusinessCity, state: f.body.primaryBusinessStateProvince, zipCode: f.body.primaryBusinessPostalCode,
    latitude: 41.08, longitude: -85.14, serviceAreaName: 'Fort Wayne', distanceFromServiceArea: 0,
    distanceFromFortWayne: 0, isWithinServiceArea: true,
  } })).status).toBe(400);
  expect(validate).toHaveBeenCalledOnce();
  expect(await db.businessMembershipInvoiceRequest.count({ where: { sourceLeadId: f.lead.id } })).toBe(0);
});

it('preserves the linked source through reviewed fixed-price agreement acceptance', async () => {
  const f = await fixture();
  const result = await (await f.send()).json();
  vi.stubEnv('OTW_BUSINESS_AGREEMENTS_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
  // Explicit review fixture. This is not evidence of the administrator UI or Stripe release.
  await db.businessMembershipInvoiceRequest.update({ where: { id: result.invoiceRequest.id }, data: { status: 'CONVERTED', invoiceWorkflowType: 'MANUAL' } });
  const adminNonce = randomUUID();
  const admin = await db.user.create({ data: { email: adminNonce + '@example.invalid', neonAuthId: adminNonce, role: 'ADMIN' } });
  expect(await publishBusinessAgreement(result.invoiceRequest.id, admin.id, {
    terms: 'Synthetic reviewed bounded membership terms.', termMonths: '6',
    expiresOn: new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10),
  })).toBe('published');
  const agreement = await db.businessMembershipAgreement.findFirstOrThrow({ where: { invoiceRequestId: result.invoiceRequest.id } });
  expect(agreement.monthlyAmountCents).toBe(69900);
  expect(await acceptBusinessAgreement(result.invoiceRequest.id, f.owner.id, { version: agreement.version, digest: agreement.digest, signerName: 'Synthetic owner', consent: 'on' })).toBe('accepted');
  expect((await db.businessMembershipInvoiceRequest.findUniqueOrThrow({ where: { sourceLeadId: f.lead.id } })).id).toBe(result.invoiceRequest.id);
});
