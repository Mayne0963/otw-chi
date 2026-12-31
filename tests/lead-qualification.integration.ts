import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/otw/leads/route';
import { GET } from '@/app/api/admin/otw/analytics/summary/route';
import { db } from './postgres';

const { requireRole } = vi.hoisted(() => ({ requireRole: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireRole }));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@/lib/services/slack', () => ({ getSlackWebhookUrl: () => null }));
beforeEach(() => requireRole.mockResolvedValue({ role: 'ADMIN' }));
afterAll(() => db.$disconnect());

const qualification = {
  version: 1, score: 100, priority: 'HIGH', recommendation: 'BUSINESS_CONTRACT_REVIEW',
  forecastCents: 99999999, forecastProfitCents: 99999998, requiresQuoteReview: false,
};
const post = (body: object) => POST(new Request('http://localhost/api/otw/leads', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));

it('retains submitted metadata without trusting forged qualification, workflow or ownership', async () => {
  const email = randomUUID() + '@example.invalid';
  const metadata = {
    compact: true, planName: 'OTW BUSINESS CORE', revenueQualification: qualification,
    salesWorkflow: { stage: 'WON' }, userId: 'forged-owner', qualificationSource: 'AUTHENTICATED_BOOKING_V1',
  };
  const response = await post({ email, interestType: 'BUSINESS_ACCOUNT', sourcePage: '/order', metadata });
  expect(response.status).toBe(200);
  const { id } = await response.json();
  expect(await db.otwLead.findUniqueOrThrow({ where: { id } })).toMatchObject({
    qualificationSource: null, metadata: { clientMetadata: metadata },
  });
  const summary = await (await GET()).json();
  expect(summary.command.prospects.some((p: { id: string }) => p.id === id)).toBe(false);
  expect(summary.command.unverifiedBookingLeads).toBeGreaterThan(0);
});

it('excludes legacy forged root metadata and admits server-qualified leads', async () => {
  const email = randomUUID() + '@example.invalid';
  const legacy = await db.otwLead.create({ data: {
    email, interestType: 'BUSINESS_ACCOUNT', sourcePage: '/order',
    metadata: { revenueQualification: qualification, salesWorkflow: { stage: 'NEW' } },
  } });
  const baseline = (await (await GET()).json()).command;
  const trusted = await db.otwLead.create({ data: {
    email, interestType: 'BUSINESS_ACCOUNT', sourcePage: '/order', qualificationSource: 'AUTHENTICATED_BOOKING_V1',
    metadata: { revenueQualification: { ...qualification, score: 25, forecastCents: 100, forecastProfitCents: 20 } },
  } });
  const summary = (await (await GET()).json()).command;
  expect(summary.forecastCents).toBe(baseline.forecastCents + 100);
  expect(summary.forecastProfitCents).toBe(baseline.forecastProfitCents + 20);
  expect(summary.prospects.some((p: { id: string }) => p.id === legacy.id)).toBe(false);
  expect(summary.qualifiedLeads).toBe(baseline.qualifiedLeads + 1);
  expect(await db.otwLead.findUniqueOrThrow({ where: { id: trusted.id } })).toBeTruthy();
  expect((await db.otwLead.findUniqueOrThrow({ where: { id: legacy.id } })).metadata).toEqual(legacy.metadata);
});

it('rejects a top-level qualification source and retains administrator access control', async () => {
  expect((await post({ email: randomUUID() + '@example.invalid', interestType: 'GENERAL_CONTACT', qualificationSource: 'AUTHENTICATED_BOOKING_V1' })).status).toBe(400);
  requireRole.mockRejectedValueOnce(new Error('Forbidden'));
  expect((await GET()).status).toBe(403);
});
