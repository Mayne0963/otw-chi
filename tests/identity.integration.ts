import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { getCurrentUser } from '@/lib/auth/roles';
import { syncUserOnDashboard } from '@/lib/user-sync';
import { POST } from '@/app/api/stripe/checkout/route';
import { createCheckoutSession } from '@/app/actions/billing';

// Never consume application connection strings. Only the disposable CI service
// or the dedicated local socket can receive these synthetic records.
const db = new PrismaClient({
  adapter: new PrismaPg(process.env.GITHUB_ACTIONS === 'true'
    ? { host: '127.0.0.1', port: 5432, database: 'otw_ci', user: 'postgres', password: 'test_only' }
    : { host: '/tmp/otw-v2-db', port: 55482, database: 'otw_ci', user: process.env.USER }),
});
const { session, create } = vi.hoisted(() => ({ session: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@neondatabase/auth/next/server', () => ({ createNeonAuth: () => ({ getSession: session }) }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    prices: { retrieve: async () => ({ id: 'price_fixture', active: true, type: 'recurring', recurring: {} }) },
    customers: { create },
    checkout: { sessions: { create } },
  }),
}));

const address = () => randomUUID() + '@example.invalid';
const login = (email: string, id = randomUUID(), emailVerified = true) => ({
  user: { id, email, emailVerified },
});
const placeholder = (email: string) => 'broskis-partner:' + email;
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
afterAll(async () => { await db.$disconnect(); });

describe('session binding on migrated PostgreSQL', () => {
  it('creates a single customer and profile during concurrent requests', async () => {
    const data = login(address());
    const users = await Promise.all(Array.from({ length: 5 }, () => resolveSessionUser(data)));
    expect(users[0]?.role).toBe('CUSTOMER');
    expect(users.every(u => u?.id === users[0]?.id)).toBe(true);
    expect(await db.customerProfile.count({ where: { userId: users[0]!.id } })).toBe(1);
  });

  it.each(['CUSTOMER', 'DRIVER', 'ADMIN', 'FRANCHISE'] as const)('preserves linked %s identity', async role => {
    const email = address();
    const original = login(email);
    const row = await db.user.create({ data: { email, role, neonAuthId: original.user.id } });
    session.mockResolvedValue({ data: login(email.toUpperCase()) });
    expect(await getCurrentUser()).toBeNull();
    expect(await syncUserOnDashboard()).toBeNull();
    expect(await resolveSessionUser(original)).toMatchObject({ id: row.id, role });
  });

  it('requires verification, then allows exactly one subject to claim the partner record', async () => {
    const email = address();
    const row = await db.user.create({ data: { email, neonAuthId: placeholder(email) } });
    expect(await resolveSessionUser(login(email, randomUUID(), false))).toBeNull();
    expect(await resolveSessionUser({ user: { email, id: randomUUID() } })).toBeNull();
    const a = login(email.toUpperCase());
    const b = login(email);
    const results = await Promise.all([resolveSessionUser(a), resolveSessionUser(b)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const saved = await db.user.findUniqueOrThrow({ where: { id: row.id } });
    expect(results.find(Boolean)).toMatchObject({ id: row.id, neonAuthId: saved.neonAuthId });
    expect(saved.neonAuthId).toBe(results[0] ? a.user.id : b.user.id);
  });

  it('denies privileged placeholders, ambiguous matches and inconsistent subjects', async () => {
    const email = address();
    await db.user.create({ data: { email, role: 'ADMIN', neonAuthId: placeholder(email) } });
    expect(await resolveSessionUser(login(email))).toBeNull();
    expect(await resolveSessionUser({ user: { id: placeholder(email), email } })).toBeNull();
    const other = address();
    await db.user.createMany({ data: [
      { email: other, neonAuthId: placeholder(other) },
      { email: other.toUpperCase(), neonAuthId: randomUUID() },
    ] });
    expect(await resolveSessionUser(login(other))).toBeNull();
    expect(await resolveSessionUser({ ...login(address()), userId: randomUUID() })).toBeNull();
  });

  it('stops both membership checkout entries before any Stripe write on collision', async () => {
    vi.stubEnv('OTW_MEMBERSHIP_SALES_ACTIVE', 'true');
    const email = address();
    await db.user.create({ data: { email, neonAuthId: randomUUID() } });
    session.mockResolvedValue({ data: login(email) });
    const response = await POST(new Request('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ priceId: 'price_fixture' }),
    }));
    expect(response.status).toBe(403);
    await expect(createCheckoutSession('BASIC')).rejects.toThrow('Account verification required');
    expect(create).not.toHaveBeenCalled();
  });
});
