import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/otw/leads/route';
import { POST as requestInvoice } from '@/app/api/membership/business-invoice-request/route';
import { deliverLeadNotifications, drainLeadNotifications } from '@/lib/lead-notification';
import { savePublicLead } from '@/lib/public-lead';
import { db } from './postgres';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), cache: (fn: unknown) => fn }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: async () => null }));
vi.mock('@/lib/geocoding', async (original) => ({
  ...await original<typeof import('@/lib/geocoding')>(),
  validateAddress: async () => ({ formattedAddress: '200 E Berry St, Fort Wayne, IN 46802' }),
}));

type Sent = { to: string[]; subject: string; text: string; html: string; reply_to?: string };
const send = vi.fn(async (..._args: [string, RequestInit]) => Response.json({ id: 'fixture' }));
const sent = () => send.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Sent);
const keys = () => send.mock.calls.map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']);

beforeEach(() => {
  send.mockClear();
  vi.stubGlobal('fetch', send);
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', 'owner@example.invalid');
  vi.stubEnv('FROM_EMAIL', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(() => db.$disconnect());

const post = (body: object, headers: Record<string, string> = {}) => POST(new Request('http://localhost/api/otw/leads', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
}));
const lead = (extra: object = {}) => ({
  submissionId: randomUUID(), name: 'Fixture', email: randomUUID() + '@example.invalid',
  interestType: 'BUSINESS_ACCOUNT', sourcePage: '/', message: 'Employee rides <b>four</b> days a week', ...extra,
});
const saved = (id: string) => db.otwLead.findUniqueOrThrow({ where: { id } });

it('saves a partnership inquiry and emails the owner its full details', async () => {
  const input = lead({ businessName: 'Fixture Logistics', phone: '260-555-0100' });
  const response = await post(input);
  expect(await response.json()).toEqual({ ok: true, id: input.submissionId });
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ to: ['owner@example.invalid'], reply_to: input.email, subject: 'New OTW business partnership inquiry' });
  for (const part of ['Fixture Logistics', '260-555-0100', 'Submitted: ', input.submissionId]) expect(sent()[0].text).toContain(part);
  expect(sent()[0].html).toContain('&lt;b&gt;four');
  expect((await saved(input.submissionId)).metadata).toMatchObject({ notification: { owner: 'SENT', customer: 'NOT_SENT' } });
});

it('identifies membership inquiries and sends a receipt only when customer email is set up', async () => {
  vi.stubEnv('FROM_EMAIL', 'hello@example.invalid');
  const input = lead({ interestType: 'MEMBERSHIP_INTEREST', message: 'Visit spam.example now' });
  await post(input);
  const [owner, receipt] = sent();
  expect(owner.subject).toBe('New OTW membership inquiry');
  expect(receipt).toMatchObject({ to: [input.email], reply_to: 'owner@example.invalid' });
  expect(receipt.text).toContain(input.submissionId);
  expect(receipt.text).not.toContain('spam.example');
  expect((await saved(input.submissionId)).metadata).toMatchObject({ notification: { owner: 'SENT', customer: 'SENT' } });
});

it('keeps the inquiry when email fails and delivers it on the daily retry exactly once', async () => {
  send.mockResolvedValueOnce(new Response('', { status: 503 }));
  const input = lead();
  expect((await post(input)).status).toBe(200);
  await db.otwLead.update({ where: { id: input.submissionId }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
  expect((await saved(input.submissionId)).metadata).toMatchObject({ notification: { owner: 'FAILED' } });
  for (let i = 0; i < 40 && await drainLeadNotifications() > 0; i++);
  expect((await saved(input.submissionId)).metadata).toMatchObject({ notification: { owner: 'SENT' } });
  const mine = keys().filter(key => key === `lead-owner-${input.submissionId}`);
  expect(mine).toHaveLength(2);
  await deliverLeadNotifications(input.submissionId);
  expect(keys().filter(key => key === `lead-owner-${input.submissionId}`)).toHaveLength(2);
});

it('never loses an inquiry when no owner inbox is configured', async () => {
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', '');
  const input = lead();
  expect((await post(input)).status).toBe(200);
  expect((await saved(input.submissionId)).metadata).toMatchObject({ notification: { owner: 'UNCONFIGURED' } });
  expect(send).not.toHaveBeenCalled();
});

it('stores one inquiry across retries, double submissions and concurrent clicks', async () => {
  const input = lead();
  const responses = await Promise.all([post(input), post(input), post({ ...input, submissionId: randomUUID() })]);
  const ids = await Promise.all(responses.map(async r => (await r.json() as { id: string }).id));
  expect(new Set(ids).size).toBe(1);
  expect(await db.otwLead.count({ where: { email: input.email } })).toBe(1);
  expect((await post({ ...input, submissionId: ids[0], message: 'Changed' })).status).toBe(409);
});

it('rejects unusable contact details and ignores automated submissions', async () => {
  expect((await post(lead({ email: undefined }))).status).toBe(400);
  expect((await post(lead({ email: 'not-an-email' }))).status).toBe(400);
  const bot = lead({ website: 'https://spam.example' });
  expect((await post(bot)).status).toBe(200);
  expect(await db.otwLead.count({ where: { email: bot.email } })).toBe(0);
  expect(send).not.toHaveBeenCalled();
});

it('limits repeated messages per person and per network address', async () => {
  const email = randomUUID() + '@example.invalid';
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) statuses.push((await post(lead({ email, message: 'Message ' + i }))).status);
  expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);

  const source = '2001:db8:' + Math.floor(Math.random() * 65535).toString(16) + '::7';
  const results: string[] = [];
  for (let i = 0; i < 21; i++) {
    results.push((await savePublicLead(db, {
      id: randomUUID(), email: randomUUID() + '@example.invalid', interestType: 'MEMBERSHIP_INTEREST', metadata: {},
    }, source)).status);
  }
  expect(results.slice(0, 20).every(r => r === 'saved')).toBe(true);
  expect(results[20]).toBe('limited');
});

it('does not overwrite a sales update saved while an email was in flight', async () => {
  const input = lead();
  await post(input);
  await db.otwLead.update({ where: { id: input.submissionId }, data: { metadata: { notification: { owner: 'FAILED' } } } });
  send.mockImplementationOnce(async () => {
    await db.otwLead.update({ where: { id: input.submissionId }, data: { metadata: { salesWorkflow: { stage: 'CONTACTED' } } } });
    return Response.json({ id: 'fixture' });
  });
  await deliverLeadNotifications(input.submissionId);
  expect((await saved(input.submissionId)).metadata).toMatchObject({
    salesWorkflow: { stage: 'CONTACTED' }, notification: { owner: 'SENT' },
  });
});

it('alerts the owner once per business membership request without the tax ID', async () => {
  const body = {
    planName: 'OTW BUSINESS CORE', businessLegalName: 'Fixture Business LLC', employeeCount: '25',
    primaryBusinessStreetAddress: '200 E Berry St', primaryBusinessCity: 'Fort Wayne', primaryBusinessStateProvince: 'IN',
    primaryBusinessPostalCode: '46802', primaryBusinessCountry: 'US', industryType: 'LOGISTICS',
    primaryContactFullName: 'Fixture Owner', primaryContactEmail: randomUUID() + '@example.invalid',
    primaryContactPhone: '2605550100', businessWebsiteUrl: '', taxIdVatNumber: '12-3456789',
  };
  const call = () => requestInvoice(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }));
  const first = await call();
  expect(await first.clone().json()).toMatchObject({ success: true });
  expect((await call()).status).toBe(200);
  expect(await db.businessMembershipInvoiceRequest.count({ where: { primaryContactEmail: body.primaryContactEmail } })).toBe(1);
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ subject: 'New OTW business membership request', reply_to: body.primaryContactEmail });
  expect(sent()[0].text).toContain('OTW BUSINESS CORE');
  expect(sent()[0].text).not.toContain('3456789');
});

it('records a waitlist request with server prices and emails its details', async () => {
  const input = lead({ interestType: 'MEMBERSHIP_INTEREST', waitlistPlan: 'PLUS', metadata: { planPrice: '$1' } });
  expect((await post(input)).status).toBe(200);
  expect(sent()[0].subject).toBe('New OTW membership waitlist request');
  expect(sent()[0].text).toContain('$169 / month');
  expect((await saved(input.submissionId)).metadata).toMatchObject({ waitlist: true, planName: 'OTW PLUS', configVersion: 0 });
  expect((await post(lead({ waitlistPlan: 'PLUS' }))).status).toBe(400);
});

it('sends a business quote request with its plan, schedule, stops and price', async () => {
  const businessRoute = { plan: 'REGULAR', schedule: 'Mon, Wed and Fri at 9', stops: 'Warehouse to four clinics', stopsPerVisit: 4, visitsPerWeek: 3 };
  await post(lead({ businessName: 'Fixture Labs', businessRoute }));
  expect(sent()[0].subject).toBe('New OTW business quote request');
  for (const part of ['Regular Route', '$1,560 / month', 'Mon, Wed and Fri at 9', 'four clinics', 'Fixture Labs']) expect(sent()[0].text).toContain(part);
  await post(lead({ businessRoute: { ...businessRoute, plan: 'CUSTOM' } }));
  expect(sent()[1].text).toContain('Custom quote');
  expect((await post(lead({ businessRoute: { ...businessRoute, visitsPerWeek: -3 } }))).status).toBe(400);
});
