export const runtime = 'nodejs';

import { afterResponse } from '@/lib/after-response';
import { sendBookingStatusEmail } from '@/lib/booking-status-email';
import { assertScheduledBookingCapacity, ScheduledCapacityError } from '@/lib/scheduled-booking-capacity';
import { NextResponse, NextRequest } from 'next/server';
import { DeliveryRequestStatus, Prisma } from '@prisma/client';
import { DELIVERY_DISPATCH_INACTIVE, deliveryDispatchActive } from '@/lib/delivery-activation';
import { DeliveryLifecycleConflict, completeDeliveryRequest, markDriverArrived, markDriverDepartedPickup } from '@/lib/driver-lifecycle-core';
import { DeliveryCancellationConflict, cancelDeliveryRequest } from '@/lib/delivery-submit';
import { getPrisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth/roles';
import { assertDriverAssignmentEligible, DriverAssignmentConflict, DriverCapacityError } from '@/lib/driver-assignment';
import {
  DISPATCH_PAYMENT_REQUIRED_ERROR,
  isDispatchBlockedByPayment,
} from '@/lib/request-payment';
import {
  createSystemRequestMessage,
  DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
} from '@/lib/request-chat';

const allowed: Record<DeliveryRequestStatus, DeliveryRequestStatus[]> = {
  DRAFT: ['REQUESTED', 'CANCELED'],
  REQUESTED: ['ASSIGNED', 'CANCELED'],
  ASSIGNED: ['PICKED_UP', 'CANCELED'],
  PICKED_UP: ['EN_ROUTE', 'CANCELED'],
  EN_ROUTE: ['DELIVERED', 'CANCELED'],
  DELIVERED: [],
  CANCELED: [],
};

export function canTransition(from: DeliveryRequestStatus, to: DeliveryRequestStatus) {
  return allowed[from]?.includes(to) ?? false;
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const prisma = getPrisma();
    const actor = await getCurrentUser();
    if (!actor) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const { id } = await ctx.params;
    const body = await req.json();
    const nextStatus = String(body?.status || '').toUpperCase();
    if (!nextStatus) {
      return NextResponse.json({ success: false, error: 'Missing status' }, { status: 400 });
    }

    const request = await prisma.deliveryRequest.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        assignedDriverId: true,
        status: true,
        serviceType: true,
        otwTrueBenefitType: true,
        paymentRequired: true,
        deliveryFeePaid: true,
        deliveryFeeCents: true,
        overageBillingMode: true,
        overageMiles: true,
        overageStatus: true,
        dispatchAt: true,
        isScheduled: true, scheduledFor: true, scheduleWindowMinutes: true, estimatedMinutes: true,
        assignedDriver: {
          select: {
            userId: true,
          },
        },
      },
    });

    if (!request) {
      return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    }

    const from = request.status as DeliveryRequestStatus;
    const to = nextStatus as DeliveryRequestStatus;
    const ownerTransition = actor.id === request.userId &&
      (to === DeliveryRequestStatus.REQUESTED || to === DeliveryRequestStatus.CANCELED);
    const driverTransition = actor.role === 'DRIVER' && actor.id === request.assignedDriver?.userId &&
      ([DeliveryRequestStatus.ASSIGNED, DeliveryRequestStatus.PICKED_UP,
        DeliveryRequestStatus.EN_ROUTE, DeliveryRequestStatus.DELIVERED] as DeliveryRequestStatus[]).includes(to);
    if (actor.role !== 'ADMIN' && !ownerTransition && !driverTransition) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
    const isTerminalReplay = from === to &&
      (to === DeliveryRequestStatus.CANCELED || to === DeliveryRequestStatus.DELIVERED);
    if (!isTerminalReplay && !canTransition(from, to)) {
      return NextResponse.json({ success: false, error: `Invalid transition ${from} -> ${to}` }, { status: 400 });
    }
    if ((to === DeliveryRequestStatus.REQUESTED || to === DeliveryRequestStatus.ASSIGNED ||
        to === DeliveryRequestStatus.PICKED_UP) && !deliveryDispatchActive(request)) {
      return NextResponse.json({ success: false, error: DELIVERY_DISPATCH_INACTIVE }, { status: 503 });
    }
    if (to === DeliveryRequestStatus.CANCELED) {
      const result = await cancelDeliveryRequest(id, request.userId, actor);
      return NextResponse.json({ success: true, request: result.request });
    }
    if (to === DeliveryRequestStatus.PICKED_UP || to === DeliveryRequestStatus.EN_ROUTE ||
        to === DeliveryRequestStatus.DELIVERED) {
      if (!request.assignedDriverId) {
        return NextResponse.json({ success: false, error: 'An assigned driver is required' }, { status: 409 });
      }
      if (to === DeliveryRequestStatus.DELIVERED) {
        const result = await completeDeliveryRequest(id, request.assignedDriverId, prisma);
        return NextResponse.json({ success: true, request: result.request });
      }
      const advance = to === DeliveryRequestStatus.PICKED_UP ? markDriverArrived : markDriverDepartedPickup;
      const updated = await advance(id, request.assignedDriverId, prisma);
      return NextResponse.json({ success: true, request: updated });
    }
    if (to === DeliveryRequestStatus.ASSIGNED && !request.assignedDriverId) {
      return NextResponse.json(
        { success: false, error: 'Assigned status requires an assigned driver' },
        { status: 400 }
      );
    }
    if (to === DeliveryRequestStatus.ASSIGNED && isDispatchBlockedByPayment(request)) {
      return NextResponse.json(
        { success: false, error: DISPATCH_PAYMENT_REQUIRED_ERROR },
        { status: 409 }
      );
    }
    if (to === DeliveryRequestStatus.ASSIGNED && request.dispatchAt && request.dispatchAt.getTime() > Date.now()) {
      return NextResponse.json(
        { success: false, error: 'Request is scheduled and not dispatchable yet' },
        { status: 409 }
      );
    }
    if (
      to === DeliveryRequestStatus.ASSIGNED &&
      request.overageBillingMode === 'INSTANT' &&
      request.overageMiles > 0 &&
      request.overageStatus !== 'PAID'
    ) {
      return NextResponse.json(
        { success: false, error: 'Request overage payment is not settled yet' },
        { status: 400 }
      );
    }
    const updated = await prisma.$transaction(async (tx) => {
      const fleetVehicleId = to === DeliveryRequestStatus.ASSIGNED && request.assignedDriverId
        ? await assertDriverAssignmentEligible(tx, request.assignedDriverId, request.id)
        : undefined;
      if (to === DeliveryRequestStatus.REQUESTED && request.isScheduled) await assertScheduledBookingCapacity(tx, request);
      const now = new Date();
      const transition = await tx.deliveryRequest.updateMany({
        where: { id, status: from, assignedDriverId: request.assignedDriverId },
        data: {
          status: to,
          ...(to === DeliveryRequestStatus.ASSIGNED ? { assignedAt: now, chatEnabled: true, chatClosedAt: null } : {}),
        },
      });
      if (transition.count !== 1) return null;

      if (to === DeliveryRequestStatus.ASSIGNED && request.assignedDriverId) {
        await tx.driverAssignment.create({
          data: { deliveryRequestId: request.id, driverId: request.assignedDriverId, assignedAt: now, fleetVehicleId },
        });
        await createSystemRequestMessage(tx, {
          deliveryRequestId: request.id,
          senderUserId: actor.id,
          senderRole: actor.role,
          messageText: DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
        });
      }
      return tx.deliveryRequest.findUniqueOrThrow({ where: { id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Request changed. Refresh and try again.' }, { status: 409 });
    }
    if (to === DeliveryRequestStatus.ASSIGNED) await afterResponse(() => sendBookingStatusEmail(id, 'CONFIRMED'));

    return NextResponse.json({ success: true, request: updated });
  } catch (e) {
    if (e instanceof ScheduledCapacityError) return NextResponse.json({ success: false, error: e.message }, { status: e.status });
    if (e instanceof DriverAssignmentConflict) {
      return NextResponse.json({ success: false, error: e.message }, { status: 409 });
    }
    if (e instanceof DriverCapacityError) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 });
    }
    if (e instanceof DeliveryLifecycleConflict || e instanceof DeliveryCancellationConflict) {
      return NextResponse.json({ success: false, error: e.message }, { status: 409 });
    }
    return NextResponse.json({ success: false, error: 'Unable to update this request' }, { status: 500 });
  }
}
