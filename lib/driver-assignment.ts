import { DeliveryRequestStatus, type Prisma } from '@prisma/client';
import { parseRequiredDriverCompliance } from './driver-compliance';
import { DELIVERY_DISPATCH_INACTIVE, deliveryDispatchActive } from './delivery-activation';
import { DISPATCH_PAYMENT_REQUIRED_ERROR, isDispatchBlockedByPayment } from './request-payment';

export const DRIVER_ACTIVE_REQUEST_STATUSES: DeliveryRequestStatus[] = [
  DeliveryRequestStatus.ASSIGNED,
  DeliveryRequestStatus.PICKED_UP,
  DeliveryRequestStatus.EN_ROUTE,
];


export class DriverCapacityError extends Error {
  constructor() {
    super('Driver already has an active request');
    this.name = 'DriverCapacityError';
  }
}

export async function lockDriverProfile(tx: Prisma.TransactionClient, driverId: string): Promise<boolean> {
  const drivers = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "DriverProfile" WHERE "id" = ${driverId} FOR UPDATE
  `;
  return drivers.length === 1;
}

/** Run inside the ReadCommitted transaction that writes the assignment. */
export async function assertDriverAssignmentEligible(
  tx: Prisma.TransactionClient,
  driverId: string,
  requestId: string,
  checkCapacity = true,
) {
  // A second assignment must wait for the first commit before reading capacity.
  if (!(await lockDriverProfile(tx, driverId))) throw new Error('Driver not found');

  if (checkCapacity) {
    const active = await tx.deliveryRequest.findFirst({
      where: {
        assignedDriverId: driverId,
        status: { in: DRIVER_ACTIVE_REQUEST_STATUSES },
        id: { not: requestId },
      },
      select: { id: true },
    });
    if (active) throw new DriverCapacityError();
  }

  await tx.$queryRaw`SELECT "id" FROM "DeliveryRequest" WHERE "id" = ${requestId} FOR UPDATE`;
  const request = await tx.deliveryRequest.findUnique({
    where: { id: requestId },
    select: {
      userId: true, serviceType: true, otwTrueBenefitType: true, dispatchAt: true, quoteBreakdown: true,
      scheduledFor: true, estimatedMinutes: true, scheduleWindowMinutes: true,
      paymentRequired: true, deliveryFeePaid: true, deliveryFeeCents: true,
      overageBillingMode: true, overageMiles: true, overageStatus: true,
    },
  });
  if (!request) throw new DriverAssignmentConflict('Request is no longer available');
  if (!deliveryDispatchActive(request)) throw new DriverAssignmentConflict(DELIVERY_DISPATCH_INACTIVE);
  if (isDispatchBlockedByPayment(request)) throw new DriverAssignmentConflict(DISPATCH_PAYMENT_REQUIRED_ERROR);

  const now = Date.now();
  if (request.dispatchAt && request.dispatchAt.getTime() > now) {
    throw new DriverAssignmentConflict('Request is scheduled and not dispatchable yet');
  }
  if (request.overageBillingMode === 'INSTANT' && request.overageMiles > 0 && request.overageStatus !== 'PAID') {
    throw new DriverAssignmentConflict('Request overage payment is not settled yet');
  }

  const serviceStart = Math.max(now, request.scheduledFor?.getTime() ?? now);
  const serviceMinutes = Math.max(1, request.estimatedMinutes ?? 0, request.scheduleWindowMinutes);
  const serviceEnd = serviceStart + serviceMinutes * 60_000;
  if (process.env.OTW_DRIVER_AVAILABILITY_REQUIRED === 'true') {
    const windows = await tx.driverAvailabilityWindow.findMany({
      where: {
        driverId,
        withdrawnAt: null,
        startsAt: { lt: new Date(serviceEnd) },
        endsAt: { gt: new Date(now) },
      },
      orderBy: { startsAt: 'asc' },
      select: { startsAt: true, endsAt: true },
    });
    let coveredUntil = now;
    for (const window of windows) {
      if (window.startsAt.getTime() > coveredUntil) break;
      coveredUntil = Math.max(coveredUntil, window.endsAt.getTime());
      if (coveredUntil >= serviceEnd) break;
    }
    if (coveredUntil < serviceEnd) {
      throw new DriverAssignmentConflict('Driver availability does not cover the estimated service period');
    }
  }

  const requiredCompliance = parseRequiredDriverCompliance(process.env.OTW_DRIVER_REQUIRED_COMPLIANCE);
  if (!requiredCompliance) throw new DriverAssignmentConflict('Driver compliance requirements are misconfigured');
  if (requiredCompliance.length) {
    const reviews = await tx.driverComplianceReview.findMany({
      where: {
        driverId,
        kind: { in: requiredCompliance },
        revokedAt: null,
        expiresAt: { gte: new Date(serviceEnd) },
      },
      distinct: ['kind'],
      select: { kind: true },
    });
    if (reviews.length !== requiredCompliance.length) {
      throw new DriverAssignmentConflict('Driver compliance is incomplete for the estimated service period');
    }
  }

  const driver = await tx.driverProfile.findUniqueOrThrow({
    where: { id: driverId },
    select: { userId: true, fleetVehicle: { select: { id: true } } },
  });
  if (driver.userId === request.userId) throw new DriverAssignmentConflict('Drivers cannot accept their own requests');

  const quote = request.quoteBreakdown;
  const preferences = quote && typeof quote === 'object' && !Array.isArray(quote) ? quote.dispatchPreferences : null;
  if (preferences && typeof preferences === 'object' && !Array.isArray(preferences) &&
      preferences.lockToPreferred === true && typeof preferences.preferredDriverId === 'string' &&
      preferences.preferredDriverId && preferences.preferredDriverId !== driverId &&
      typeof preferences.lockExpiresAtIso === 'string' && Date.parse(preferences.lockExpiresAtIso) > now) {
    throw new DriverAssignmentConflict('Request is reserved for a preferred driver');
  }

  const vehicleId = driver.fleetVehicle?.id;
  if (vehicleId) {
    const [vehicle] = await tx.$queryRaw<{ status: string }[]>`
      SELECT "status"::text AS status FROM "FleetVehicle" WHERE "id" = ${vehicleId} FOR UPDATE
    `;
    if (vehicle?.status !== 'AVAILABLE') throw new DriverAssignmentConflict('Assigned fleet vehicle is unavailable');
    const downtime = await tx.fleetMaintenanceWindow.findFirst({
      where: { vehicleId, outcome: null, startsAt: { lt: new Date(serviceEnd) }, endsAt: { gt: new Date(now) } },
      select: { id: true },
    });
    if (downtime) throw new DriverAssignmentConflict('Assigned fleet vehicle has maintenance during the service period');
  } else if (process.env.OTW_FLEET_VEHICLE_REQUIRED === 'true') {
    throw new DriverAssignmentConflict('Driver requires an available fleet vehicle');
  }
  return vehicleId;
}

export class DriverAssignmentConflict extends Error {}
