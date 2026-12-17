import { DeliveryRequestStatus, type Prisma } from '@prisma/client';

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
export async function assertDriverAssignmentCapacity(
  tx: Prisma.TransactionClient,
  driverId: string,
  requestId: string,
) {
  // A second assignment must wait for the first commit before reading capacity.
  if (!(await lockDriverProfile(tx, driverId))) throw new Error('Driver not found');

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
