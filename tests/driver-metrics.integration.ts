import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as evaluateDriverTiers } from '@/app/api/cron/driver-tiers/route';
import { PATCH as rateDelivery } from '@/app/api/requests/[id]/rating/route';
import { completeDeliveryRequest } from '@/lib/driver-lifecycle-core';
import { db } from './postgres';

const { currentUser, fixtureIds } = vi.hoisted(() => ({ currentUser: vi.fn(), fixtureIds: [] as string[] }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: currentUser }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  const scoped = db.$extends({
    query: {
      driverProfile: {
        findMany({ args, query }) {
          return query({ ...args, where: { AND: [args.where ?? {}, { id: { in: fixtureIds } }] } });
        },
      },
    },
  });
  return { getPrisma: () => db, prisma: scoped };
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CRON_SECRET', 'isolated-fixture-only');
  fixtureIds.length = 0;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

const sweep = (token = 'isolated-fixture-only') => evaluateDriverTiers(new Request('http://localhost/cron', {
  headers: { authorization: `Bearer ${token}` },
}));

async function fixture() {
  const createUser = (role: 'CUSTOMER' | 'DRIVER') => {
    const nonce = randomUUID();
    return db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce, role } });
  };
  const [customer, driver] = await Promise.all([createUser('CUSTOMER'), createUser('DRIVER')]);
  const profile = await db.driverProfile.create({
    data: {
      userId: driver.id,
      performanceMetrics: {
        completedJobs: 49, onTimeCount: 49, onTimeRateRolling: 1,
        ratingSum: 49, ratingCount: 10, avgRatingRolling: 4.9,
        earlyCount: 16, complaintCount: 1, custom: { retained: true },
      },
    },
  });
  fixtureIds.push(profile.id);
  return { customer, driver, profile };
}

it('checks cron authorization and preserves counters while evaluating tiers alongside completion', async () => {
  const { customer, profile } = await fixture();
  const order = await db.deliveryRequest.create({
    data: { userId: customer.id, assignedDriverId: profile.id, pickupAddress: 'Fixture', dropoffAddress: 'Fixture',
      status: 'EN_ROUTE', serviceType: 'FOOD', arrivedAt: new Date(), estimatedMinutes: 20, serviceMilesFinal: 8 },
  });
  await db.driverTimeLog.create({
    data: { driverId: profile.id, deliveryRequestId: order.id, startTime: new Date(Date.now() - 600000) },
  });
  expect((await sweep('invalid')).status).toBe(401);
  const [response] = await Promise.all([sweep(), completeDeliveryRequest(order.id, profile.id, db)]);
  expect(response.status).toBe(200);
  expect((await sweep()).status).toBe(200);
  expect(await db.driverProfile.findUnique({ where: { id: profile.id } })).toMatchObject({
    tierLevel: 'STANDARD', hourlyRateCents: 1800,
    performanceMetrics: {
      completedJobs: 50, onTimeCount: 50, earlyCount: 17, ratingSum: 49, ratingCount: 10,
      complaintCount: 1, custom: { retained: true }, lastEvaluatedAt: expect.any(String),
    },
  });
});

it('records the rating while preserving cron fields and excludes deliveries without timing evidence', async () => {
  const { customer, driver, profile } = await fixture();
  const order = await db.deliveryRequest.create({
    data: { userId: customer.id, assignedDriverId: profile.id, pickupAddress: 'Fixture', dropoffAddress: 'Fixture',
      status: 'DELIVERED', serviceType: 'FOOD', estimatedMinutes: 20 },
  });
  const invoke = () => rateDelivery(new NextRequest('http://localhost/rating', {
    method: 'PATCH', body: JSON.stringify({ rating: 5 }),
  }), { params: Promise.resolve({ id: order.id }) });

  currentUser.mockResolvedValue(driver);
  expect((await invoke()).status).toBe(403);
  currentUser.mockResolvedValue(customer);
  const [rating, cron] = await Promise.all([invoke(), sweep()]);
  expect(rating.status).toBe(200);
  expect(cron.status).toBe(200);
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({ customerRating: 5 });
  expect(await db.driverProfile.findUnique({ where: { id: profile.id } })).toMatchObject({
    rating: 5,
    performanceMetrics: {
      completedJobs: 1, onTimeCount: 0, earlyCount: 0, ratingCount: 1, ratingSum: 5,
      custom: { retained: true }, lastEvaluatedAt: expect.any(String),
    },
  });
});
