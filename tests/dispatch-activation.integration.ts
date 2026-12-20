import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as assign } from '@/app/api/app/requests/assign/route';
import { POST as status } from '@/app/api/app/requests/[id]/status/route';
import { assignDriverAction, updateRequestAction } from '@/app/admin/requests/actions';
import { addAvailability, withdrawAvailability } from '@/app/admin/drivers/[id]/availability/actions';
import { recordCompliance, revokeCompliance } from '@/app/admin/drivers/[id]/compliance/actions';
import { registerFleetVehicle, updateFleetVehicle } from '@/app/admin/fleet/actions';
import { closeMaintenance, scheduleMaintenance } from '@/app/admin/fleet/[id]/maintenance/actions';
import { acceptJob } from '@/app/actions/driver';
import { acceptDeliveryRequest, markDriverArrived } from '@/lib/driver-lifecycle-core';
import { db } from './postgres';

const { currentUser } = vi.hoisted(() => ({ currentUser: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({
  getCurrentUser: currentUser,
  async requireRole(allowed: string[]) {
    const actor = await currentUser();
    if (!actor || !allowed.includes(actor.role)) throw new Error('Unauthorized');
    return actor;
  },
}));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db, prisma: db };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(path); },
}));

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


function adminForm(id: string, status: string, driverId: string | null, notes = '') {
  const form = new FormData();
  form.set('id', id);
  form.set('status', status);
  form.set('assignedDriverId', driverId ?? '');
  form.set('notes', notes);
  return form;
}

it('blocks inactive and busy assignments from the admin edit form', async () => {
  const { owner, driver, profile, order } = await fixture('RIDE');
  const adminId = randomUUID();
  const admin = await db.user.create({
    data: { id: adminId, email: adminId + '@example.invalid', neonAuthId: adminId, role: 'ADMIN' },
  });
  currentUser.mockResolvedValue(driver);
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id))).rejects.toThrow('Unauthorized');
  currentUser.mockResolvedValue(admin);
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id))).rejects.toThrow('Dispatch+is+not+active');
  await db.deliveryRequest.update({ where: { id: order.id }, data: { serviceType: 'FOOD' } });
  const busy = await db.deliveryRequest.create({
    data: { userId: owner.id, pickupAddress: 'Fixture', dropoffAddress: 'Fixture', status: 'ASSIGNED',
      serviceType: 'FOOD', assignedDriverId: profile.id },
  });
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id))).rejects.toThrow('Driver+already+has+an+active+request');
  const quickAssign = new FormData();
  quickAssign.set('id', order.id);
  quickAssign.set('driverProfileId', profile.id);
  await expect(assignDriverAction(quickAssign)).rejects.toThrow('Driver+already+has+an+active+request');

  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  await db.deliveryRequest.update({ where: { id: busy.id }, data: { status: 'DELIVERED' } });
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id, 'Dispatch note')))
    .rejects.toThrow(new RegExp(`^/admin/requests/${order.id}$`));
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
    status: 'ASSIGNED', assignedAt: expect.any(Date), notes: 'Dispatch note',
  });
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(1);
});

it('accrues driver earnings through the actual admin completion action', async () => {
  const { driver, profile, order } = await fixture();
  const adminId = randomUUID();
  currentUser.mockResolvedValue(await db.user.create({
    data: { id: adminId, email: adminId + '@example.invalid', neonAuthId: adminId, role: 'ADMIN' },
  }));
  await db.deliveryRequest.update({
    where: { id: order.id },
    data: { status: 'EN_ROUTE', assignedDriverId: profile.id, arrivedAt: new Date(), serviceMilesFinal: 10, tipCents: 120 },
  });
  await db.driverTimeLog.create({
    data: { driverId: profile.id, deliveryRequestId: order.id, startTime: new Date(Date.now() - 600000) },
  });
  await expect(updateRequestAction(adminForm(order.id, 'DELIVERED', profile.id, 'Completed by dispatch')))
    .rejects.toThrow(new RegExp(`^/admin/requests/${order.id}$`));
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
    status: 'DELIVERED', completedAt: expect.any(Date), notes: 'Completed by dispatch',
  });
  expect(await db.driverEarnings.findUnique({ where: { driverId: driver.id } })).toMatchObject({ tipCents: 120 });
  expect(await db.driverTimeLog.count({ where: { deliveryRequestId: order.id, endTime: { not: null } } })).toBe(1);
});

it('enforces a preferred-driver reservation across assignment entry points until it expires', async () => {
  const { driver, profile, otherProfile, order } = await fixture();
  const adminId = randomUUID();
  const admin = await db.user.create({
    data: { id: adminId, email: adminId + '@example.invalid', neonAuthId: adminId, role: 'ADMIN' },
  });
  const preference = (expires: number) => ({
    dispatchPreferences: { preferredDriverId: otherProfile.id, lockToPreferred: true,
      lockExpiresAtIso: new Date(expires).toISOString() },
  });
  await db.deliveryRequest.update({
    where: { id: order.id }, data: { quoteBreakdown: preference(Date.now() + 60_000) },
  });
  currentUser.mockResolvedValue(driver);
  expect((await assign(post({ id: order.id, driverProfileId: profile.id }))).status).toBe(409);
  expect(await acceptJob(order.id)).toMatchObject({ ok: false, error: 'Request is reserved for a preferred driver' });
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('reserved for a preferred driver');
  currentUser.mockResolvedValue(admin);
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id))).rejects.toThrow('reserved+for+a+preferred+driver');
  await expect(updateRequestAction(adminForm(order.id, 'REQUESTED', profile.id))).rejects.toThrow('reserved+for+a+preferred+driver');

  await db.deliveryRequest.update({ where: { id: order.id }, data: { assignedDriverId: profile.id } });
  expect((await transition(order.id, 'ASSIGNED')).status).toBe(409);
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  expect(await db.requestMessage.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  expect(await db.driverTimeLog.count({ where: { deliveryRequestId: order.id } })).toBe(0);

  await db.deliveryRequest.update({
    where: { id: order.id }, data: { quoteBreakdown: preference(Date.now() - 1000) },
  });
  expect((await transition(order.id, 'ASSIGNED')).status).toBe(200);
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(1);
});

it('enforces continuous availability and audits administrator roster changes', async () => {
  vi.stubEnv('OTW_DRIVER_AVAILABILITY_REQUIRED', 'true');
  const { driver, profile, otherProfile, order } = await fixture();
  const admin = { id: randomUUID(), role: 'ADMIN' };
  const path = `/admin/drivers/${profile.id}/availability`;
  const clock = Date.now();
  const form = (start: number, end: number) => {
    const data = new FormData();
    data.set('startsAt', new Date(clock + start * 60_000).toISOString().slice(0, 16));
    data.set('endsAt', new Date(clock + end * 60_000).toISOString().slice(0, 16));
    return data;
  };

  currentUser.mockResolvedValue(driver);
  await expect(addAvailability(profile.id, form(-10, 20))).rejects.toThrow('Unauthorized');
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('Driver availability');
  currentUser.mockResolvedValue(admin);
  await expect(addAvailability(profile.id, form(20, 10))).rejects.toThrow('?error=range');
  await Promise.all([
    expect(addAvailability(profile.id, form(-10, 20))).rejects.toThrow(path),
    expect(addAvailability(profile.id, form(-10, 20))).rejects.toThrow(path),
  ]);
  expect(await db.driverAvailabilityWindow.count({ where: { driverId: profile.id } })).toBe(1);

  await expect(addAvailability(profile.id, form(21, 90))).rejects.toThrow(path);
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id)))
    .rejects.toThrow('Driver+availability');
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);

  await expect(addAvailability(profile.id, form(20, 90))).rejects.toThrow(path);
  const last = await db.driverAvailabilityWindow.findFirstOrThrow({
    where: { driverId: profile.id, startsAt: new Date(String(form(20, 90).get('startsAt')) + ':00Z') },
  });
  expect(last.createdByUserId).toBe(admin.id);
  await expect(withdrawAvailability(otherProfile.id, last.id)).rejects.toThrow('/availability');
  expect(await db.driverAvailabilityWindow.findUnique({ where: { id: last.id } }))
    .toMatchObject({ withdrawnAt: null });
  await acceptDeliveryRequest(order.id, profile.id, db);
  await expect(withdrawAvailability(profile.id, last.id)).rejects.toThrow(path);
  expect(await db.driverAvailabilityWindow.findUnique({ where: { id: last.id } }))
    .toMatchObject({ withdrawnAt: expect.any(Date), withdrawnByUserId: admin.id });
  const bridge = await db.driverAvailabilityWindow.findFirstOrThrow({
    where: { driverId: profile.id, startsAt: new Date(String(form(21, 90).get('startsAt')) + ':00Z') },
  });
  currentUser.mockResolvedValue(driver);
  await expect(withdrawAvailability(profile.id, bridge.id)).rejects.toThrow('Unauthorized');
  expect((await transition(order.id, 'PICKED_UP')).status).toBe(200);
});

it('requires current reviews through estimated completion and preserves revocation on form replay', async () => {
  const { driver, profile, otherProfile, order } = await fixture();
  const admin = { id: randomUUID(), role: 'ADMIN' };
  const path = `/admin/drivers/${profile.id}/compliance`;
  const date = (days: number) => new Date(Date.now() + days * 86_400_000);
  const form = (kind: string, days: number) => {
    const data = new FormData();
    data.set('kind', kind);
    data.set('validThrough', date(days).toISOString().slice(0, 10));
    return data;
  };
  await db.deliveryRequest.update({
    where: { id: order.id },
    data: { isScheduled: true, scheduledFor: date(3), dispatchAt: date(-1) },
  });
  vi.stubEnv('OTW_DRIVER_REQUIRED_COMPLIANCE', 'LICEENSE');
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('misconfigured');
  vi.stubEnv('OTW_DRIVER_REQUIRED_COMPLIANCE', 'LICENSE, TRAINING, LICENSE');
  currentUser.mockResolvedValue(driver);
  await expect(recordCompliance(profile.id, randomUUID(), form('LICENSE', 7))).rejects.toThrow('Unauthorized');
  const license = randomUUID();
  currentUser.mockResolvedValue(admin);
  await expect(recordCompliance(profile.id, randomUUID(), form('LICENSE', -1))).rejects.toThrow('?error=invalid');
  await Promise.all([
    expect(recordCompliance(profile.id, license, form('LICENSE', 7))).rejects.toThrow(path),
    expect(recordCompliance(profile.id, license, form('LICENSE', 7))).rejects.toThrow(path),
  ]);
  expect(await db.driverComplianceReview.count({ where: { driverId: profile.id } })).toBe(1);
  const shortTraining = randomUUID();
  await expect(recordCompliance(profile.id, shortTraining, form('TRAINING', 1))).rejects.toThrow(path);
  await expect(updateRequestAction(adminForm(order.id, 'ASSIGNED', profile.id))).rejects.toThrow('Driver+compliance');
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);

  const renewedTraining = randomUUID();
  await expect(recordCompliance(profile.id, renewedTraining, form('TRAINING', 7))).rejects.toThrow(path);
  await expect(revokeCompliance(otherProfile.id, license)).rejects.toThrow('/compliance');
  expect(await db.driverComplianceReview.findUnique({ where: { id: license } }))
    .toMatchObject({ revokedAt: null, verifiedById: admin.id });
  currentUser.mockResolvedValue(driver);
  await expect(revokeCompliance(profile.id, license)).rejects.toThrow('Unauthorized');
  currentUser.mockResolvedValue(admin);
  await expect(revokeCompliance(profile.id, license)).rejects.toThrow(path);
  await expect(recordCompliance(profile.id, license, form('LICENSE', 7))).rejects.toThrow(path);
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('Driver compliance');
  for (const id of [license, shortTraining]) {
    expect(await db.driverComplianceReview.findUnique({ where: { id } }))
      .toMatchObject({ revokedAt: expect.any(Date), revokedById: admin.id });
  }
  await expect(recordCompliance(profile.id, randomUUID(), form('LICENSE', 7))).rejects.toThrow(path);
  await acceptDeliveryRequest(order.id, profile.id, db);
  expect(await db.deliveryRequest.findUnique({ where: { id: order.id } }))
    .toMatchObject({ assignedDriverId: profile.id, status: 'ASSIGNED' });
});

it('prevents fleet double assignment and downtime dispatch while retaining the job vehicle snapshot', async () => {
  const { driver, profile, otherProfile, order } = await fixture();
  const admin = { id: randomUUID(), role: 'ADMIN' };
  const path = '/admin/fleet';
  const registration = (code: string) => {
    const form = new FormData();
    form.set('code', code);
    form.set('label', 'Synthetic vehicle');
    return form;
  };
  const vehicleForm = (driverId: string, status = 'AVAILABLE') => {
    const form = new FormData();
    form.set('driverId', driverId);
    form.set('status', status);
    return form;
  };
  const codes = [randomUUID().toUpperCase().slice(0, 8), randomUUID().toUpperCase().slice(0, 8)];
  currentUser.mockResolvedValue(driver);
  await expect(registerFleetVehicle(registration(codes[0]))).rejects.toThrow('Unauthorized');

  vi.stubEnv('OTW_FLEET_VEHICLE_REQUIRED', 'true');
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('requires an available fleet vehicle');
  currentUser.mockResolvedValue(admin);
  await Promise.all([codes[0], codes[0], codes[1]].map((code) =>
    expect(registerFleetVehicle(registration(code))).rejects.toThrow(path)));
  const duplicate = registration(codes[0]);
  duplicate.set('label', 'Different synthetic vehicle');
  await expect(registerFleetVehicle(duplicate)).rejects.toThrow('?error=duplicateCode');
  const vehicles = await db.fleetVehicle.findMany({ where: { code: { in: codes } } });
  expect(vehicles).toHaveLength(2);

  const outcomes = await Promise.allSettled(vehicles.map((vehicle) =>
    updateFleetVehicle(vehicle.id, vehicle.revision, vehicleForm(profile.id))));
  expect(outcomes.map((result) => result.status === 'rejected' ? result.reason.message : 'no redirect').sort())
    .toEqual([path, path + '?error=alreadyAssigned']);
  const vehicle = await db.fleetVehicle.findUniqueOrThrow({ where: { driverId: profile.id } });
  expect(await db.fleetVehicleChange.findMany({ where: { vehicleId: vehicle.id }, orderBy: { revision: 'asc' } }))
    .toMatchObject([{ revision: 0, actorId: admin.id, driverId: null }, { revision: 1, actorId: admin.id, driverId: profile.id }]);

  await expect(updateFleetVehicle(vehicle.id, vehicle.revision, vehicleForm(profile.id, 'MAINTENANCE')))
    .rejects.toThrow(path);
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('fleet vehicle is unavailable');
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  await expect(updateFleetVehicle(vehicle.id, 1, vehicleForm(profile.id))).rejects.toThrow('?error=stale');
  await expect(updateFleetVehicle(vehicle.id, 2, vehicleForm(profile.id))).rejects.toThrow(path);

  await acceptDeliveryRequest(order.id, profile.id, db);
  await expect(updateFleetVehicle(vehicle.id, 3, vehicleForm(otherProfile.id))).rejects.toThrow('?error=busy');
  await expect(updateFleetVehicle(vehicle.id, 3, vehicleForm(profile.id, 'MAINTENANCE'))).rejects.toThrow(path);
  currentUser.mockResolvedValue(driver);
  expect((await transition(order.id, 'PICKED_UP')).status).toBe(200);
  await db.deliveryRequest.update({ where: { id: order.id }, data: { status: 'DELIVERED' } });
  currentUser.mockResolvedValue(admin);
  await expect(updateFleetVehicle(vehicle.id, 4, vehicleForm(otherProfile.id))).rejects.toThrow(path);
  expect(await db.driverAssignment.findFirst({ where: { deliveryRequestId: order.id } }))
    .toMatchObject({ driverId: profile.id, fleetVehicleId: vehicle.id });
  expect(await db.fleetVehicle.findUnique({ where: { id: vehicle.id } }))
    .toMatchObject({ driverId: otherProfile.id });
});

it('honors scheduled vehicle downtime through estimated completion and preserves maintenance closure', async () => {
  const { driver, profile, order } = await fixture();
  const admin = { id: randomUUID(), role: 'ADMIN' };
  const code = randomUUID().slice(0, 8).toUpperCase();
  const [vehicle, other] = await Promise.all([
    db.fleetVehicle.create({ data: { driverId: profile.id, code, label: 'Synthetic fleet vehicle' } }),
    db.fleetVehicle.create({ data: { code: code + '-2', label: 'Other synthetic vehicle' } }),
  ]);
  const path = `/admin/fleet/${vehicle.id}/maintenance`;
  const clock = Math.floor(Date.now() / 60_000) * 60_000;
  const minutes = (offset: number) => new Date(clock + offset * 60_000);
  const windowForm = (start: number, end: number) => {
    const data = new FormData();
    data.set('summary', 'Synthetic service');
    data.set('startsAt', minutes(start).toISOString().slice(0, 16));
    data.set('endsAt', minutes(end).toISOString().slice(0, 16));
    return data;
  };
  const closeForm = (outcome: string, cost = '') => {
    const data = new FormData();
    data.set('outcome', outcome);
    data.set('actualCost', cost);
    return data;
  };
  await db.deliveryRequest.update({
    where: { id: order.id }, data: { scheduledFor: minutes(60), estimatedMinutes: 40, isScheduled: true },
  });

  const overlap = randomUUID();
  currentUser.mockResolvedValue(driver);
  await expect(scheduleMaintenance(vehicle.id, overlap, windowForm(70, 80))).rejects.toThrow('Unauthorized');
  currentUser.mockResolvedValue(admin);
  await expect(scheduleMaintenance(vehicle.id, randomUUID(), windowForm(80, 70))).rejects.toThrow('?error=window');
  await Promise.all([
    expect(scheduleMaintenance(vehicle.id, overlap, windowForm(70, 80))).rejects.toThrow(path),
    expect(scheduleMaintenance(vehicle.id, overlap, windowForm(70, 80))).rejects.toThrow(path),
  ]);
  expect(await db.fleetMaintenanceWindow.count({ where: { vehicleId: vehicle.id } })).toBe(1);
  await expect(acceptDeliveryRequest(order.id, profile.id, db)).rejects.toThrow('maintenance during the service period');
  expect(await db.driverAssignment.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  await expect(closeMaintenance(other.id, overlap, closeForm('CANCELED'))).rejects.toThrow('/maintenance');
  expect(await db.fleetMaintenanceWindow.findUniqueOrThrow({ where: { id: overlap } })).toMatchObject({ outcome: null });
  await expect(closeMaintenance(vehicle.id, overlap, closeForm('CANCELED'))).rejects.toThrow(path);
  await expect(scheduleMaintenance(vehicle.id, overlap, windowForm(70, 80))).rejects.toThrow(path);
  expect(await db.fleetMaintenanceWindow.findUniqueOrThrow({ where: { id: overlap } }))
    .toMatchObject({ outcome: 'CANCELED', actualCostCents: null, recordedById: admin.id, closedById: admin.id });

  const work = randomUUID();
  await expect(scheduleMaintenance(vehicle.id, work, windowForm(95, 102))).rejects.toThrow(path);
  await expect(closeMaintenance(vehicle.id, work, closeForm('COMPLETED', '-1'))).rejects.toThrow('?error=cost');
  currentUser.mockResolvedValue(driver);
  await expect(closeMaintenance(vehicle.id, work, closeForm('COMPLETED'))).rejects.toThrow('Unauthorized');
  currentUser.mockResolvedValue(admin);
  await expect(closeMaintenance(vehicle.id, work, closeForm('COMPLETED', '42.10'))).rejects.toThrow(path);
  await expect(closeMaintenance(vehicle.id, work, closeForm('COMPLETED', '50'))).rejects.toThrow(path);
  expect(await db.fleetMaintenanceWindow.findUniqueOrThrow({ where: { id: work } }))
    .toMatchObject({ outcome: 'COMPLETED', actualCostCents: 4210, closedById: admin.id });

  await expect(scheduleMaintenance(vehicle.id, randomUUID(), windowForm(100, 130))).rejects.toThrow(path);
  await acceptDeliveryRequest(order.id, profile.id, db);
  await expect(scheduleMaintenance(vehicle.id, randomUUID(), windowForm(-1, 130))).rejects.toThrow(path);
  currentUser.mockResolvedValue(driver);
  expect((await transition(order.id, 'PICKED_UP')).status).toBe(200);
});
