import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/partner/orders/route';
import { POST as ready } from '@/app/api/partner/orders/[id]/ready/route';
import { db } from './postgres';

vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});

const partnerKey = 'only-for-local-partner-tests';

function fixture(scheduledDate?: string) {
  const email = `partner-${randomUUID()}@example.invalid`;
  const orderId = randomUUID();
  const request = (key = partnerKey) =>
    new Request('http://localhost/api/partner/orders', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        scheduled_delivery_date: scheduledDate,
        restaurant_id: 'synthetic-restaurant',
        order_id: orderId,
        customer: { email, name: 'Synthetic partner customer' },
        delivery_address: { street: '100 Fixture Ave', city: 'Fort Wayne', state: 'IN', zip_code: '46802' },
        totals: { subtotal: 20, tax: 1.4, delivery_fee: 9.99, total: 31.39 },
      }),
    });
  return { request, email, orderId };
}

beforeEach(() => vi.stubEnv('OTW_PARTNER_API_KEY', partnerKey));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

it.each([undefined, 'false'])('rejects inactive partner bookings (%s) without persisting an order or account', async (flag) => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', flag);
  const { request, email, orderId } = fixture();
  expect((await POST(request('incorrect-key'))).status).toBe(401);
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    success: false,
    error: 'Delivery operations are inactive. No order was created.',
  });
  expect(await db.user.count({ where: { email } })).toBe(0);
  expect(await db.deliveryRequest.count({ where: { idempotencyKey: orderId } })).toBe(0);
});

it('creates one order and one customer for concurrent retries when operations are enabled', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  const { request, email, orderId } = fixture();
  const responses = await Promise.all([POST(request()), POST(request()), POST(request())]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 201]);
  const [first, ...replays] = await Promise.all(responses.map((response) => response.json()));
  expect(first.otw_order_id).toEqual(expect.any(String));
  for (const replay of replays) expect(replay).toMatchObject({ otw_order_id: first.otw_order_id });
  const otw_order_id = first.otw_order_id;
  expect(await db.user.count({ where: { email } })).toBe(1);
  const customer = await db.user.findUniqueOrThrow({ where: { email } });
  expect(await db.deliveryRequest.findMany({ where: { userId: customer.id, idempotencyKey: orderId } }))
    .toMatchObject([{ id: otw_order_id, deliveryFeePaid: true, deliveryFeeCents: 999 }]);
});


it('admits one of two concurrent scheduled partner orders and preserves its dispatch window when marked ready', async () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  vi.stubEnv('OTW_SCHEDULED_CONCURRENT_CAPACITY', '1');
  const date = new Date(Date.UTC(2080, 0, 1 + await db.user.count())).toISOString().slice(0, 10);
  const first = fixture(date);
  const second = fixture(date);
  const replies = await Promise.all([POST(first.request()), POST(second.request())]);
  expect(replies.map((response) => response.status).sort()).toEqual([201, 409]);
  const winner = replies.findIndex((response) => response.status === 201);
  const rejected = [first, second][1 - winner];
  expect(await db.user.count({ where: { email: rejected.email } })).toBe(0);
  const id = (await replies[winner].json()).otw_order_id as string;
  const before = await db.deliveryRequest.findUniqueOrThrow({ where: { id } });
  expect(before.dispatchAt?.getTime()).toBeGreaterThan(Date.now());
  expect((await ready([first, second][winner].request(), { params: Promise.resolve({ id }) })).status).toBe(200);
  expect((await db.deliveryRequest.findUniqueOrThrow({ where: { id } })).dispatchAt).toEqual(before.dispatchAt);
});
