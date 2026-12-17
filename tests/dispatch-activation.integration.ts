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
  await db.deliveryRequest.update({ where: { id: order.id }, data: { status: 'PICKED_UP' } });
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
