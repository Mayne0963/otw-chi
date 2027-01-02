import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeCredits, createQuote, reviewExtend, saveConfig, updateAdvance, updateQuote } from '@/app/admin/otw/actions';
import { POST as estimate } from '@/app/api/otw/estimate/quote/route';
import { DEFAULT_OTW_CONFIG, getOtwConfig, type OtwConfig } from '@/lib/otw-config';
import { config } from './fixtures/otw-config';
import { db } from './postgres';

const user = vi.hoisted(() => ({ current: null as { id: string; role: string } | null }));
vi.mock('@/lib/db', async () => ({ getPrisma: () => db }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({
  getCurrentUser: async () => user.current,
  requireRole: async (roles: string[]) => {
    if (!user.current) throw new Error('Unauthorized');
    if (!roles.includes(user.current.role)) throw new Error('Forbidden');
    return user.current;
  },
}));

beforeEach(async () => { user.current = { id: 'admin-fixture', role: 'ADMIN' }; await db.otwConfigVersion.deleteMany(); });
afterEach(async () => { vi.unstubAllEnvs(); await db.otwConfigVersion.deleteMany(); });
afterAll(() => db.$disconnect());

const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data; };
const flat = (node: object, path: string[] = []): Record<string, string> => Object.assign({}, ...Object.entries(node).map(([key, value]) =>
  value && typeof value === 'object' ? flat(value, [...path, key]) : value === false ? {} : { [[...path, key].join('.')]: value === true ? 'on' : String(value) }));
const configForm = (config: OtwConfig, version: number, extra = {}) => form({ ...flat(config), version: String(version), reason: 'Fixture change', ...extra });
const ask = async (body: object) => { const response = await estimate(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) })); return { status: response.status, body: await response.json() }; };
const trip = { points: [{ lat: 41.0793, lng: -85.1394 }, { lat: 41.1306, lng: -85.1289 }], serviceType: 'FOOD', serviceAt: '2027-03-10T17:00:00.000Z' };

it('every admin action refuses customers and signed-out visitors', async () => {
  for (const current of [null, { id: 'customer', role: 'CUSTOMER' }, { id: 'driver', role: 'DRIVER' }]) {
    user.current = current;
    for (const action of [saveConfig, createQuote, updateQuote, changeCredits, reviewExtend, updateAdvance]) await expect(action({}, form({ step: 'paid' }))).rejects.toThrow(/Unauthorized|Forbidden/);
  }
});

it('a saved price change is versioned, audited and used by the public estimate', async () => {
  const before = await ask(trip);
  const next = structuredClone(DEFAULT_OTW_CONFIG);
  next.services.FOOD.minimum = 9900;
  expect(await saveConfig({}, configForm(next, 0))).toMatchObject({ ok: expect.stringContaining('version 1') });
  expect(await getOtwConfig(db)).toMatchObject({ version: 1, config: { services: { FOOD: { minimum: 9900 } } } });
  expect((await ask(trip)).body).toMatchObject({ totalCents: 9900, priceVersion: 1 });
  expect(before.body.totalCents).toBeLessThan(9900);
  expect(await saveConfig({}, configForm(DEFAULT_OTW_CONFIG, 0))).toMatchObject({ error: expect.stringContaining('newer version') });
  next.costs.minimumMargin = 5;
  expect(await saveConfig({}, configForm(next, 1))).toMatchObject({ error: expect.any(String) });
  next.costs.minimumMargin = 0.2; next.availability.acceptingUrgent = false;
  await saveConfig({}, configForm(next, 1));
  expect((await ask({ ...trip, urgency: 'RESCUE' })).status).toBe(409);
  expect(await db.otwAuditEvent.count({ where: { action: 'CONFIG_CHANGED', actorId: 'admin-fixture' } })).toBeGreaterThanOrEqual(2);
});

it('the public estimate never reveals costs and rejects manipulated input', async () => {
  const { status, body } = await ask({ ...trip, urgency: 'RESCUE' });
  expect(status).toBe(200);
  expect(Object.keys(body).sort()).toEqual(['lines', 'priceVersion', 'roadDistance', 'serviceMiles', 'totalCents']);
  for (const change of [{ points: [trip.points[0]] }, { shoppingMinutes: -5 }, { urgency: 'FREE' }, { totalCents: 1 }, { dedicatedHours: -2 }, { points: [{ lat: 999, lng: 0 }, trip.points[1]] }, { serviceType: 'RIDE' }]) {
    expect((await ask({ ...trip, ...change })).status, JSON.stringify(change)).toBe(400);
  }
});

it('creates a quote from the admin form in Fort Wayne time and validates money', async () => {
  await db.otwConfigVersion.create({ data: { version: 1, config, reason: 'Fixture', createdById: 'admin-fixture' } });
  const lead = await db.otwLead.create({ data: { interestType: 'SERVICE_REQUEST', metadata: { websitePriceCents: 3500 } } });
  const values = { leadId: lead.id, serviceType: 'FOOD', serviceMiles: '8', serviceAt: '2027-03-10T12:00', urgency: 'SCHEDULED', price: '35.00' };
  expect(await createQuote({}, form({ ...values, price: '35.005' }))).toMatchObject({ error: expect.stringContaining('dollars') });
  expect(await createQuote({}, form({ ...values, drivingMiles: '16' }))).toMatchObject({ error: expect.stringContaining('both') });
  expect(await createQuote({}, form({ ...values, price: '19' }))).toMatchObject({ error: expect.stringContaining('below the floor') });
  const result = await createQuote({}, form(values));
  expect(result.link).toMatch(/\/quote\/[\w-]{43}$/);
  expect(await db.serviceQuote.findFirst({ where: { leadId: lead.id } })).toMatchObject({ priceCents: 3500, floorCents: 2028, tokenHash: expect.not.stringContaining(result.link!.slice(-43)) });
});

it('adjusts a balance once per form and needs a real customer', async () => {
  const email = randomUUID() + '@example.invalid', key = randomUUID();
  const { id } = await db.user.create({ data: { email, neonAuthId: randomUUID() } });
  const values = { email, key, amount: '15', reason: 'Late delivery' };
  expect(await changeCredits({}, form(values))).toEqual({ ok: 'Balance updated.' });
  await changeCredits({}, form(values));
  expect((await db.mayneCreditLot.aggregate({ where: { userId: id }, _sum: { remainingCents: true } }))._sum.remainingCents).toBe(1500);
  expect(await changeCredits({}, form({ ...values, email: 'nobody@example.invalid' }))).toMatchObject({ error: expect.stringContaining('No customer') });
});
