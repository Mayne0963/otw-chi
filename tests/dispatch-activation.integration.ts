import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as assign } from '@/app/api/app/requests/assign/route';
import { POST as status } from '@/app/api/app/requests/[id]/status/route';
import { acceptJob } from '@/app/actions/driver';
import { acceptDeliveryRequest, markDriverArrived } from '@/lib/driver-lifecycle-core';
import { db } from './postgres';

const { currentUser } = vi.hoisted(() => ({ currentUser: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: currentUser }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db, prisma: db };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const post = (body: object) => new NextRequest('http://localhost/dispatch', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const transition = (id: string, next: string) =>
  status(post({ status: next }), { params: Promise.resolve({ id }) });

async function fixture(serviceType: 'FOOD' | 'RIDE' | 'CONCIERGE' = 'FOOD', roadside = false) {
  const createUser = (role: 'CUSTOMER' | 'DRIVER' | 'ADMIN') => {
    const id = randomUUID();
    return db.user.create({ data: { email: id + '@example.invalid', neonAuthId: id, role } });
  };
  const [owner, driver, otherDriver] = await Promise.all([
    createUser('CUSTOMER'), createUser('DRIVER'), createUser('DRIVER'),
  ]);
  const [profile, otherProfile] = await Promise.all([
    db.driverProfile.create({ data: { userId: driver.id } }),
    db.driverProfile.create({ data: { userId: otherDriver.id } }),
  ]);
  const order = await db.deliveryRequest.create({
    data: {
      userId: owner.id, pickupAddress: 'Fixture', dropoffAddress: 'Destination',
      status: 'REQUESTED', serviceType, paymentRequired: false,
      otwTrueBenefitType: roadside ? 'ROADSIDE_ASSIST' : undefined,
    },
  });
  return { owner, driver, otherDriver, profile, otherProfile, order };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('OTW_ROADSIDE_OPERATIONS_ACTIVE', 'false');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

it.each(['RIDE', 'CONCIERGE'] as const)('blocks inactive %s dispatch across assignment paths', async (service) => {
  const { driver, profile, order } = await fixture(service, service === 'CONCIERGE');
  currentUser.mockResolvedValue(driver);
  expect((await assign(post({ id: order.id, driverProfileId: profile.id }))).status).toBe(503);
  expect(await acceptJob(order.id)).toMatchObject({ ok: false, code: 'NOT_DISPATCHABLE' });
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('Dispatch is not active');
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
    status: 'REQUESTED', assignedDriverId: null,
  });

  await db.deliveryRequest.update({ where: { id: order.id }, data: { assignedDriverId: profile.id } });
  expect((await transition(order.id, 'ASSIGNED')).status).toBe(503);
  await db.deliveryRequest.update({ where: { id: order.id }, data: { status: 'ASSIGNED' } });
  expect((await transition(order.id, 'PICKED_UP')).status).toBe(503);
  await expect(markDriverArrived(order.id, profile.id, db)).rejects.toThrow('Dispatch is not active');
  await db.deliveryRequest.update({ where: { id: order.id }, data: { status: 'PICKED_UP', arrivedAt: new Date() } });
  expect((await transition(order.id, 'EN_ROUTE')).status).toBe(200);
});

it('requires authority over the order and driver before changing operational state', async () => {
  const { driver, owner, profile, otherProfile, order } = await fixture();
  currentUser.mockResolvedValue(null);
  expect((await transition(order.id, 'CANCELED')).status).toBe(401);
  currentUser.mockResolvedValue(driver);
  expect((await transition(order.id, 'CANCELED')).status).toBe(403);
  expect((await assign(post({ id: order.id, driverProfileId: otherProfile.id }))).status).toBe(403);
  currentUser.mockResolvedValue(owner);
  expect((await transition(order.id, 'ASSIGNED')).status).toBe(403);
  currentUser.mockResolvedValue(driver);
  expect((await assign(post({ id: order.id, driverProfileId: profile.id }))).status).toBe(200);
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(1);
});

it('allows only one winner when two drivers accept the same order', async () => {
  const { profile, otherProfile, order } = await fixture();
  const results = await Promise.allSettled([
    acceptDeliveryRequest(order.id, profile.id, db),
    acceptDeliveryRequest(order.id, otherProfile.id, db),
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(1);
});

it('keeps one active order when a driver accepts different jobs through concurrent entry points', async () => {
  const { owner, driver, profile, order } = await fixture();
  currentUser.mockResolvedValue(driver);
  const [apiOrder, transitionOrder, coreOrder] = await Promise.all(
    [null, profile.id, null].map((assignedDriverId) =>
      db.deliveryRequest.create({
        data: {
          userId: owner.id, pickupAddress: 'Fixture', dropoffAddress: 'Destination',
          status: 'REQUESTED', serviceType: 'FOOD', paymentRequired: false, assignedDriverId,
        },
      }),
    ),
  );
  const results = await Promise.allSettled([
    acceptJob(order.id),
    assign(post({ id: apiOrder.id, driverProfileId: profile.id })),
    transition(transitionOrder.id, 'ASSIGNED'),
    acceptDeliveryRequest(coreOrder.id, profile.id, db),
  ]);

  const successes = results.filter((result) =>
    result.status === 'fulfilled' &&
    (result.value instanceof Response ? result.value.ok :
      'ok' in result.value ? result.value.ok : result.value.status === 'ASSIGNED'),
  );
  expect(successes).toHaveLength(1);
  expect(await db.deliveryRequest.count({ where: { assignedDriverId: profile.id, status: 'ASSIGNED' } })).toBe(1);
  const settled = await db.deliveryRequest.findFirstOrThrow({ where: { assignedDriverId: profile.id, status: 'ASSIGNED' } });
  expect(settled.assignedAt).toBeInstanceOf(Date);
  expect(await db.driverAssignment.findMany({ where: { driverId: profile.id } })).toMatchObject([
    { deliveryRequestId: settled.id, assignedAt: settled.assignedAt },
  ]);
  const jobIds = [order, apiOrder, transitionOrder, coreOrder].map(({ id }) => id);
  expect(await db.requestMessage.count({ where: { deliveryRequestId: { in: jobIds } } })).toBe(1);

  // Model a completed prior job, then verify capacity becomes available again.
  await db.deliveryRequest.update({ where: { id: settled.id }, data: { status: 'DELIVERED' } });
  const waiting = [order, apiOrder, coreOrder].find(({ id }) => id !== settled.id)!;
  expect(await acceptDeliveryRequest(waiting.id, profile.id, db)).toMatchObject({
    id: waiting.id, assignedDriverId: profile.id, status: 'ASSIGNED',
  });
});

it('completes an assigned delivery once through the public status workflow', async () => {
  const { driver, profile, order } = await fixture();
  currentUser.mockResolvedValue(driver);
  await db.deliveryRequest.update({
    where: { id: order.id },
    data: { serviceMilesFinal: 10, deliveryFeeCents: 2900, deliveryFeePaid: true, estimatedMinutes: 20, tipCents: 120 },
  });
  expect((await assign(post({ id: order.id, driverProfileId: profile.id }))).status).toBe(200);
  expect((await transition(order.id, 'PICKED_UP')).status).toBe(200);
  expect((await transition(order.id, 'EN_ROUTE')).status).toBe(200);

  const replies = await Promise.all([transition(order.id, 'DELIVERED'), transition(order.id, 'DELIVERED')]);
  expect(replies.map((r) => r.status)).toEqual([200, 200]);
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
    status: 'DELIVERED', arrivedAt: expect.any(Date), completedAt: expect.any(Date), chatEnabled: false,
  });
  const earnings = await db.driverEarnings.findUniqueOrThrow({ where: { driverId: driver.id } });
  expect(earnings.amountCents).toBeGreaterThan(0);
  expect(earnings.tipCents).toBe(120);
  expect(await db.driverProfile.findUnique({ where: { id: profile.id } })).toMatchObject({
    performanceMetrics: { completedJobs: 1 },
  });
  expect((await transition(order.id, 'DELIVERED')).status).toBe(200);
  expect(await db.driverEarnings.findUnique({ where: { driverId: driver.id } })).toMatchObject({
    amountCents: earnings.amountCents,
  });
  expect(await db.driverTimeLog.count({ where: { deliveryRequestId: order.id, endTime: { not: null } } })).toBe(1);
  expect(await db.requestMessage.count({ where: { deliveryRequestId: order.id, isSystem: true } })).toBe(2);
});


it('leaves historical delivered orders without completion evidence for review', async () => {
  const { driver, profile, order } = await fixture();
  currentUser.mockResolvedValue(driver);
  await db.deliveryRequest.update({
    where: { id: order.id },
    data: { status: 'DELIVERED', assignedDriverId: profile.id },
  });
  expect((await transition(order.id, 'DELIVERED')).status).toBe(409);
  expect(await db.driverEarnings.count({ where: { driverId: driver.id } })).toBe(0);
});
