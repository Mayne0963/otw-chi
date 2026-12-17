import { DeliveryRequestStatus, type Role } from '@prisma/client';
import { getPrisma } from './db';
import { cancelDeliveryRequest, DeliveryCancellationConflict } from './delivery-submit';
import {
  completeDeliveryRequest, DeliveryLifecycleConflict, markDriverArrived, markDriverDepartedPickup,
} from './driver-lifecycle-core';

type AdminLifecycleStatus = 'CANCELED' | 'PICKED_UP' | 'EN_ROUTE' | 'DELIVERED';

const nextAdminStatuses: Record<DeliveryRequestStatus, DeliveryRequestStatus[]> = {
  DRAFT: ['REQUESTED', 'CANCELED'],
  REQUESTED: ['ASSIGNED', 'CANCELED'],
  ASSIGNED: ['PICKED_UP', 'CANCELED'],
  PICKED_UP: ['EN_ROUTE', 'DELIVERED', 'CANCELED'],
  EN_ROUTE: ['DELIVERED', 'CANCELED'],
  DELIVERED: [],
  CANCELED: [],
};

export function adminRequestStatusOptions(status: DeliveryRequestStatus) {
  return [status, ...nextAdminStatuses[status]];
}

export function canChangeAdminRequestDriver(status: DeliveryRequestStatus) {
  return status === 'DRAFT' || status === 'REQUESTED' || status === 'ASSIGNED';
}

export function isAdminLifecycleStatus(status: string): status is AdminLifecycleStatus {
  return status === 'CANCELED' || status === 'PICKED_UP' || status === 'EN_ROUTE' || status === 'DELIVERED';
}

export async function applyAdminRequestLifecycle(
  id: string,
  status: AdminLifecycleStatus,
  actor: { id: string; role: Role },
  options?: { driverId: string | null },
) {
  if (actor.role !== 'ADMIN') throw new Error('Unauthorized');

  const prisma = getPrisma();
  const request = await prisma.deliveryRequest.findUnique({
    where: { id },
    select: { userId: true, assignedDriverId: true },
  });
  if (!request) throw new DeliveryLifecycleConflict('Request not found.');
  if (options && options.driverId !== request.assignedDriverId) {
    throw new DeliveryLifecycleConflict('Save driver assignment separately from the status change.');
  }

  if (status === DeliveryRequestStatus.CANCELED) {
    return (await cancelDeliveryRequest(id, request.userId, actor)).request;
  }
  if (!request.assignedDriverId) throw new DeliveryLifecycleConflict('An assigned driver is required.');
  if (status === DeliveryRequestStatus.DELIVERED) {
    return (await completeDeliveryRequest(id, request.assignedDriverId, prisma)).request;
  }
  const advance = status === DeliveryRequestStatus.PICKED_UP ? markDriverArrived : markDriverDepartedPickup;
  return await advance(id, request.assignedDriverId, prisma);
}

export function adminLifecycleError(error: unknown): string {
  if (error instanceof DeliveryLifecycleConflict || error instanceof DeliveryCancellationConflict) return error.message;
  return 'Unable to update this request. Please try again.';
}
