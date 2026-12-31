'use server';

import { afterResponse } from '@/lib/after-response';
import { sendBookingStatusEmail } from '@/lib/booking-status-email';
import { assertScheduledBookingCapacity, ScheduledCapacityError } from '@/lib/scheduled-booking-capacity';
import { DeliveryRequestStatus, Prisma } from '@prisma/client';
import { adminLifecycleError, adminRequestStatusOptions, applyAdminRequestLifecycle, canChangeAdminRequestDriver, isAdminLifecycleStatus } from '@/lib/admin-request-lifecycle';
import { DELIVERY_DISPATCH_INACTIVE, deliveryDispatchActive } from '@/lib/delivery-activation';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth/roles';
import { assertDriverAssignmentEligible, DriverAssignmentConflict, DriverCapacityError, DRIVER_ACTIVE_REQUEST_STATUSES } from '@/lib/driver-assignment';
import { DISPATCH_PAYMENT_REQUIRED_ERROR, isDispatchBlockedByPayment } from '@/lib/request-payment';
import { createSystemRequestMessage, DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE } from '@/lib/request-chat';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';

export async function cancelRequestAction(formData: FormData) {
  const actor = await requireRole(['ADMIN']);
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;
  const detailPath = `/admin/requests/${encodeURIComponent(id)}`;
  try {
    await applyAdminRequestLifecycle(id, 'CANCELED', actor);
  } catch (error) {
    const query = new URLSearchParams({ cancelError: adminLifecycleError(error) });
    redirect(`${detailPath}?${query.toString()}`);
  }
  revalidatePath('/admin/requests');
  revalidatePath(detailPath);
  revalidatePath(`/requests/${encodeURIComponent(id)}`);
  redirect(detailPath);
}

function buildEditErrorPath(id: string, message: string) {
  const params = new URLSearchParams({ id, editError: message });
  return `/admin/requests/${id}/edit?${params.toString()}`;
}

class StaleAdminRequestError extends Error {
  constructor() { super('Request changed. Refresh and try again.'); }
}

export async function updateRequestAction(formData: FormData) {
  return await saveAdminRequest(formData, false);
}

export async function assignDriverAction(formData: FormData) {
  return await saveAdminRequest(formData, true);
}

async function saveAdminRequest(formData: FormData, fromList: boolean) {
  const actor = await requireRole(['ADMIN']);

  const id = String(formData.get('id') ?? '').trim();
  const statusInput = String(formData.get('status') ?? '').trim();
  const driverIdInput = String(formData.get(fromList ? 'driverProfileId' : 'assignedDriverId') ?? '').trim();
  const notesInput = String(formData.get('notes') ?? '').trim();

  const errorPath = (message: string) => fromList
    ? `/admin/requests?${new URLSearchParams({ assignError: message })}`
    : buildEditErrorPath(id, message);
  if (!id || (fromList && !driverIdInput)) redirect(errorPath('Missing request or driver selection.'));

  const prisma = getPrisma();

  // Check for DeliveryRequest
  const dr = await prisma.deliveryRequest.findUnique({
    where: { id },
    select: {
      status: true,
      notes: true,
      serviceType: true,
      otwTrueBenefitType: true,
      assignedDriverId: true,
      userId: true,
      paymentRequired: true,
      deliveryFeePaid: true,
      deliveryFeeCents: true,
      overageBillingMode: true,
      overageMiles: true,
      overageStatus: true,
      dispatchAt: true,
      isScheduled: true, scheduledFor: true, scheduleWindowMinutes: true, estimatedMinutes: true,
    }
  });

  if (!dr) {
    redirect(errorPath('Request not found.'));
  }

  if (fromList && dr.status !== 'REQUESTED') redirect(errorPath('Request is no longer available for assignment.'));
  const nextStatus = fromList ? DeliveryRequestStatus.ASSIGNED : statusInput as DeliveryRequestStatus;
  if (!adminRequestStatusOptions(dr.status).includes(nextStatus)) {
    redirect(errorPath('This status transition is unavailable.'));
  }
  const nextDriverId = driverIdInput || null;
  const notes = fromList ? dr.notes : notesInput || null;
  const statusChanged = nextStatus !== dr.status;
  const driverChanged = nextDriverId !== dr.assignedDriverId;

  if (statusChanged && isAdminLifecycleStatus(nextStatus)) {
    try {
      await applyAdminRequestLifecycle(id, nextStatus, actor, { driverId: nextDriverId });
      await prisma.deliveryRequest.updateMany({ where: { id, status: nextStatus }, data: { notes } });
    } catch (error) {
      redirect(errorPath(adminLifecycleError(error)));
    }
  } else {
    if (driverChanged && !canChangeAdminRequestDriver(dr.status)) {
      redirect(errorPath('The driver cannot change after pickup or closure.'));
    }
    if (nextStatus === 'ASSIGNED' && !nextDriverId) {
      redirect(errorPath('Assigned status requires an assigned driver.'));
    }

    const newAssignment = Boolean(nextDriverId && (driverChanged || (statusChanged && nextStatus === 'ASSIGNED')));
    if ((statusChanged || newAssignment) && !deliveryDispatchActive(dr)) {
      redirect(errorPath(DELIVERY_DISPATCH_INACTIVE));
    }
    if (newAssignment && nextDriverId) {
      if (isDispatchBlockedByPayment(dr)) redirect(errorPath(DISPATCH_PAYMENT_REQUIRED_ERROR));
      if (dr.dispatchAt && dr.dispatchAt.getTime() > Date.now()) {
        redirect(errorPath('Request is scheduled and not dispatchable yet.'));
      }
      if (dr.overageBillingMode === 'INSTANT' && dr.overageMiles > 0 && dr.overageStatus !== 'PAID') {
        redirect(errorPath('Request overage payment is not settled yet.'));
      }
      const driver = await prisma.driverProfile.findUnique({ where: { id: nextDriverId }, select: { userId: true } });
      if (!driver) redirect(errorPath('Driver not found.'));
      if (driver.userId === dr.userId) redirect(errorPath('Drivers cannot accept their own requests.'));
    }

    try {
      await prisma.$transaction(async (tx) => {
        const fleetVehicleId = newAssignment && nextDriverId
          ? await assertDriverAssignmentEligible(tx, nextDriverId, id, DRIVER_ACTIVE_REQUEST_STATUSES.includes(nextStatus))
          : undefined;
        if (statusChanged && nextStatus === 'REQUESTED' && dr.isScheduled) await assertScheduledBookingCapacity(tx, dr);
        const activated = newAssignment && nextStatus === 'ASSIGNED';
        const assignedAt = new Date();
        const update = await tx.deliveryRequest.updateMany({
          where: { id, status: dr.status, assignedDriverId: dr.assignedDriverId,
            ...(newAssignment ? {
              paymentRequired: dr.paymentRequired, deliveryFeePaid: dr.deliveryFeePaid,
              deliveryFeeCents: dr.deliveryFeeCents, overageBillingMode: dr.overageBillingMode,
              overageMiles: dr.overageMiles, overageStatus: dr.overageStatus, dispatchAt: dr.dispatchAt,
            } : {}),
          },
          data: { status: nextStatus, assignedDriverId: nextDriverId, notes,
            ...(activated ? { assignedAt, chatEnabled: true, chatClosedAt: null } : {}),
          },
        });
        if (update.count !== 1) throw new StaleAdminRequestError();
        if (activated && nextDriverId) {
          await tx.driverAssignment.create({ data: { deliveryRequestId: id, driverId: nextDriverId, assignedAt, fleetVehicleId } });
          await createSystemRequestMessage(tx, {
            deliveryRequestId: id, senderUserId: actor.id, senderRole: actor.role,
            messageText: DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
          });
        }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      const message = error instanceof ScheduledCapacityError || error instanceof DriverCapacityError || error instanceof DriverAssignmentConflict || error instanceof StaleAdminRequestError
        ? error.message : 'Unable to save changes right now. Please try again.';
      redirect(errorPath(message));
    }
    if (newAssignment && nextStatus === 'ASSIGNED') await afterResponse(() => sendBookingStatusEmail(id, 'CONFIRMED'));
  }

  revalidatePath('/admin/requests');
  revalidatePath(`/admin/requests/${id}`);
  revalidatePath(`/admin/requests/${id}/edit`);
  redirect(fromList ? '/admin/requests' : `/admin/requests/${encodeURIComponent(id)}`);
}
