import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { acceptBusinessAgreement, publishBusinessAgreement, withdrawBusinessAgreement } from '@/lib/business-membership-agreement';
import { db } from './postgres';

vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
beforeEach(() => {
  vi.stubEnv('OTW_BUSINESS_AGREEMENTS_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

async function userFixture() {
  const nonce = randomUUID();
  return db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
}

async function fixture(planName = 'OTW BUSINESS CORE', workflow = 'STRIPE_DRAFT_READY') {
  const owner = await userFixture();
  const admin = await userFixture();
  const nonce = randomUUID();
  const request = await db.businessMembershipInvoiceRequest.create({ data: {
    userId: owner.id, planName, status: 'CONVERTED', invoiceWorkflowType: workflow,
    stripeInvoiceId: workflow === 'STRIPE_DRAFT_READY' ? 'in_' + nonce : null,
    businessLegalName: 'Fixture Business', employeeCount: 12, industryType: 'OTHER',
    primaryBusinessStreetAddress: 'Synthetic street', primaryBusinessCity: 'Indianapolis',
    primaryBusinessStateProvince: 'IN', primaryBusinessPostalCode: '46201', primaryBusinessCountry: 'United States',
    primaryContactFullName: 'Test Contact', primaryContactEmail: owner.email, primaryContactPhone: '3175550100',
  } });
  const input = {
    terms: 'Approved synthetic agreement terms.',
    termMonths: '6',
    expiresOn: new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10),
  };
  const publish = (changes = {}) => publishBusinessAgreement(request.id, admin.id, { ...input, ...changes });
  const latest = () => db.businessMembershipAgreement.findFirstOrThrow({
    where: { invoiceRequestId: request.id, testMode: true }, orderBy: { version: 'desc' },
  });
  return { owner, admin, request, publish, latest };
}

function acceptance(version: number, digest: string, signerName = 'Owner Name') {
  return { version, digest, signerName, consent: 'on' };
}

it('deduplicates an identical publish and records only the owning account acceptance', async () => {
  const { owner, request, admin, publish, latest } = await fixture();
  expect(await Promise.all([publish({ monthlyAmount: '1' }), publish()])).toEqual(['published', 'published']);
  const agreement = await latest();
  expect(agreement).toMatchObject({
    version: 1, monthlyAmountCents: 69900, termMonths: 6, testMode: true, publishedByUserId: admin.id,
  });
  const input = acceptance(agreement.version, agreement.digest);
  const outsider = await userFixture();
  expect(await acceptBusinessAgreement(request.id, outsider.id, input)).toBe('unavailable');
  expect(await acceptBusinessAgreement(request.id, owner.id, { ...input, consent: undefined })).toBe('invalid');
  expect(await Promise.all([
    acceptBusinessAgreement(request.id, owner.id, input),
    acceptBusinessAgreement(request.id, owner.id, { ...input, signerName: 'Other entry' }),
  ])).toEqual(['accepted', 'accepted']);
  const recorded = await latest();
  expect(recorded.acceptedByUserId).toBe(owner.id);
  expect(recorded.acceptedAt).toBeInstanceOf(Date);
  expect(['Owner Name', 'Other entry']).toContain(recorded.signerName);
  expect(await acceptBusinessAgreement(request.id, owner.id, { ...input, signerName: 'Late replacement' })).toBe('accepted');
  expect((await latest()).signerName).toBe(recorded.signerName);
  expect(await publish({ terms: 'Changed terms' })).toBe('accepted');
  expect(await withdrawBusinessAgreement(request.id, admin.id, agreement.digest)).toBe('stale');
  expect(await db.paymentTransaction.count({ where: { userId: owner.id } })).toBe(0);
  expect(await db.membershipSubscription.count({ where: { userId: owner.id } })).toBe(0);
});

it('blocks superseded, mismatched and withdrawn versions and preserves the published text', async () => {
  const { owner, admin, request, publish, latest } = await fixture();
  expect(await publish()).toBe('published');
  const first = await latest();
  expect(await publish({ terms: 'Revised synthetic agreement terms.' })).toBe('published');
  const second = await latest();
  expect(second.version).toBe(2);
  expect(second.digest).not.toBe(first.digest);
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(first.version, first.digest))).toBe('stale');
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(second.version, first.digest))).toBe('stale');
  expect(await withdrawBusinessAgreement(request.id, admin.id, first.digest)).toBe('stale');
  expect(await withdrawBusinessAgreement(request.id, admin.id, second.digest)).toBe('withdrawn');
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(second.version, second.digest))).toBe('stale');
  expect(await db.businessMembershipAgreement.findUnique({ where: { id: first.id } })).toEqual(first);
  expect(await publish({ terms: 'Third signature snapshot.' })).toBe('published');
  const third = await latest();
  await db.businessMembershipAgreement.update({
    where: { id: third.id }, data: { terms: 'Modified outside the agreement workflow' },
  });
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(third.version, third.digest))).toBe('stale');
});

it('requires explicit custom pricing, a finite service scope and a current offer', async () => {
  const { owner, request, publish, latest } = await fixture('OTW TRUE', 'MANUAL');
  expect(await publish()).toBe('invalid');
  expect(await publish({ monthlyAmount: '1000', monthlyLimit: '4', serviceUnit: 'scheduled deliveries' })).toBe('invalid');
  const terms = { monthlyAmount: '1500.50', monthlyLimit: '4', serviceUnit: 'scheduled deliveries' };
  expect(await publish({ ...terms, expiresOn: '2020-01-01' })).toBe('invalid');
  expect(await publish(terms)).toBe('published');
  const agreement = await latest();
  expect(agreement).toMatchObject({ monthlyAmountCents: 150050, monthlyLimit: 4, serviceUnit: 'scheduled deliveries' });
  await db.businessMembershipAgreement.update({
    where: { id: agreement.id }, data: { expiresAt: new Date(Date.now() - 1000) },
  });
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(agreement.version, agreement.digest))).toBe('stale');
});

it('denies guest requests and isolates test agreement acceptance from live mode', async () => {
  const { owner, request, publish, latest } = await fixture();
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'false');
  expect(await publish()).toBe('disabled');
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'true');
  expect(await publish()).toBe('published');
  const agreement = await latest();
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  expect(await acceptBusinessAgreement(request.id, owner.id, acceptance(agreement.version, agreement.digest))).toBe('stale');
  await db.businessMembershipInvoiceRequest.update({ where: { id: request.id }, data: { userId: null } });
  expect(await publish()).toBe('unavailable');
});
