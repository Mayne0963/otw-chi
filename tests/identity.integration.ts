import { randomUUID } from 'node:crypto';
import { db } from './postgres';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSessionUser } from '@/lib/auth/session-user';
import { getCurrentUser } from '@/lib/auth/roles';
import { syncUserOnDashboard } from '@/lib/user-sync';
import { POST } from '@/app/api/stripe/checkout/route';
import { createCheckoutSession } from '@/app/actions/billing';

const { session, create, retrieve, listSessions, listSubscriptions } = vi.hoisted(() => ({
  session: vi.fn(),create:vi.fn(),retrieve:vi.fn(),listSessions:vi.fn(),listSubscriptions:vi.fn(),
}));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@neondatabase/auth/next/server', () => ({ createNeonAuth: () => ({ getSession: session }) }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    prices: { retrieve },
    customers: { create },
    checkout: { sessions: { create,list:listSessions } },
    subscriptions:{list:listSubscriptions},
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
    vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'true');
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

describe('membership checkout integrity', () => {
  const price = {
    id: 'price_basic_fixture', active: true, type: 'recurring', currency: 'usd',
    billing_scheme: 'per_unit', unit_amount: 9900,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  };
  const checkout = (input: object) => POST(new Request('http://localhost/api/stripe/checkout', {
    method: 'POST', headers: { origin: 'https://untrusted.invalid' }, body: JSON.stringify(input),
  }));
  const setup = () => {
    vi.stubEnv('OTW_MEMBERSHIP_SALES_ACTIVE', 'true');
    vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'true');
    vi.stubEnv('STRIPE_PRICE_BASIC', price.id);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://otw.example.invalid');
    const data = login(address());
    session.mockResolvedValue({ data });
    listSessions.mockResolvedValue({data:[],has_more:false});
    listSubscriptions.mockImplementation(async function*(){});
    return data;
  };

  it('does not start inactive sales', async () => {
    vi.stubEnv('OTW_MEMBERSHIP_SALES_ACTIVE', 'false');
    expect((await checkout({ plan: 'basic' })).status).toBe(503);
    await expect(createCheckoutSession('BASIC')).rejects.toThrow('not active');
    expect(session).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { plan: 'basic', priceId: 'price_other' },
    { plan: 'black', priceId: price.id },
    { plan: 'basic', planId: 'missing' },
    { priceId: 'price_unknown' },
    {},
  ])('rejects inconsistent selection %j before provider access', async input => {
    setup();
    expect((await checkout(input)).status).toBe(400);
    expect(retrieve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { active: false }, { unit_amount: 10 }, { currency: 'cad' },
    { recurring: { ...price.recurring, interval: 'year' } },
    { recurring: { ...price.recurring, interval_count: 2 } },
    { recurring: { ...price.recurring, usage_type: 'metered' } },
  ])('rejects incorrect provider terms %j in both entry points', async mismatch => {
    setup();
    retrieve.mockResolvedValue({ ...price, ...mismatch });
    expect((await checkout({ plan: 'basic' })).status).toBe(400);
    await expect(createCheckoutSession('BASIC')).rejects.toThrow('Plan or price unavailable');
    expect(create).not.toHaveBeenCalled();
  });

  it('uses the selected price and trusted origin without changing paid benefits', async () => {
    const data = setup();
    const user = await resolveSessionUser(data);
    const plan = await db.membershipPlan.upsert({
      where: { name: 'OTW PLUS' }, create: { name: 'OTW PLUS' }, update: {},
    });
    await db.membershipSubscription.create({
      data: { userId: user!.id, planId: plan.id, stripePriceId: 'price_plus_fixture', status: 'ACTIVE' },
    });
    retrieve.mockResolvedValue(price);
    create.mockResolvedValueOnce({ id: 'cus_test' }).mockResolvedValueOnce({ status:'open',url: 'https://checkout.invalid' });
    expect((await checkout({ plan: 'basic', priceId: price.id })).status).toBe(200);
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({
      customer: 'cus_test', line_items: [{ price: price.id, quantity: 1 }],
      success_url: expect.stringMatching(/^https:\/\/otw\.example\.invalid\//),
    }),expect.objectContaining({idempotencyKey:expect.any(String)}));
    expect(await db.membershipSubscription.findUnique({ where: { userId: user!.id } }))
      .toMatchObject({ planId: plan.id, stripePriceId: 'price_plus_fixture', status: 'ACTIVE' });
  });

  it('serializes concurrent membership checkout and reuses one signed provider session',async()=>{
    const data=setup();
    const user=await resolveSessionUser(data);
    retrieve.mockResolvedValue(price);
    let sessionValue:Record<string,unknown>|undefined;
    listSessions.mockImplementation(async()=>({data:sessionValue?[sessionValue]:[],has_more:false}));
    create.mockImplementation(async (input)=>{
      if(!input.customer)return {id:'cus_concurrent_fixture'};
      sessionValue={id:'cs_fixture',mode:'subscription',status:'open',metadata:input.metadata,url:'https://checkout.invalid/existing'};
      return sessionValue;
    });
    const actions = [
      checkout({ plan: 'basic' }),
      checkout({ plan: 'basic' }),
      createCheckoutSession('BASIC').catch((error: unknown) => error),
    ] as const;
    const [first, second, redirected] = await Promise.all(actions);
    const responses = [first, second];
    expect(redirected).toMatchObject({ digest: expect.stringContaining('https://checkout.invalid/existing') });
    for(const response of responses){
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({url:'https://checkout.invalid/existing'});
    }
    expect(create).toHaveBeenCalledTimes(2);
    expect(await db.membershipSubscription.count({where:{userId:user!.id,stripeCustomerId:'cus_concurrent_fixture'}})).toBe(1);
    expect(create.mock.calls[0][1]).toEqual({idempotencyKey:`membership-customer:${user!.id}`});
    sessionValue={...sessionValue,metadata:{userId:user!.id,priceId:'price_other'}};
    expect((await checkout({plan:'basic'})).status).toBe(409);
    listSubscriptions.mockImplementation(async function*(){yield {status:'active'};});
    expect((await checkout({plan:'basic'})).status).toBe(409);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
