export const runtime = 'nodejs';

import { afterResponse } from '@/lib/after-response';
import { sendBookingStatusEmail } from '@/lib/booking-status-email';
import { DELIVERY_DISPATCH_INACTIVE, deliveryDispatchActive } from '@/lib/delivery-activation';
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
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

export async function POST(req: Request) {
  try {
    const user = await getCurrentUser();
    if (!user || (user.role !== 'DRIVER' && user.role !== 'ADMIN')) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const prisma = getPrisma();
    const body = await req.json();
    const id = String(body?.id || '');
    const driverProfileId = String(body?.driverProfileId || '');
    if (!id || !driverProfileId) {
      return NextResponse.json({ success: false, error: 'Missing id or driverProfileId' }, { status: 400 });
    }

    const [request, driverProfile] = await Promise.all([
      prisma.deliveryRequest.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          status: true,
          assignedDriverId: true,
          serviceType: true,
          otwTrueBenefitType: true,
          paymentRequired: true,
          deliveryFeePaid: true,
          deliveryFeeCents: true,
          overageBillingMode: true,
          overageMiles: true,
          overageStatus: true,
          dispatchAt: true,
        },
      }),
      prisma.driverProfile.findUnique({
        where: { id: driverProfileId },
        select: { id: true, userId: true },
      }),
    ]);

    if (!request) {
      return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 });
    }
    if (!driverProfile) {
      return NextResponse.json({ success: false, error: 'Driver not found' }, { status: 404 });
    }
    if (user.role !== 'ADMIN' && user.id !== driverProfile.userId) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
    if (!deliveryDispatchActive(request)) {
      return NextResponse.json({ success: false, error: DELIVERY_DISPATCH_INACTIVE }, { status: 503 });
    }
    if (request.status !== 'REQUESTED' || request.assignedDriverId) {
      return NextResponse.json({ success: false, error: 'Request is no longer available' }, { status: 409 });
    }
    if (isDispatchBlockedByPayment(request)) {
      return NextResponse.json(
        { success: false, error: DISPATCH_PAYMENT_REQUIRED_ERROR },
        { status: 409 }
      );
    }
    if (request.dispatchAt && request.dispatchAt.getTime() > Date.now()) {
      return NextResponse.json(
        { success: false, error: 'Request is scheduled and not dispatchable yet' },
        { status: 409 }
      );
    }
    if (
      request.overageBillingMode === 'INSTANT' &&
      request.overageMiles > 0 &&
      request.overageStatus !== 'PAID'
    ) {
      return NextResponse.json(
        { success: false, error: 'Request overage payment is not settled yet' },
        { status: 400 }
      );
    }
    if (request.userId === driverProfile.userId) {
      return NextResponse.json(
        { success: false, error: 'Drivers cannot accept their own requests' },
        { status: 400 }
      );
    }
    const updated = await prisma.$transaction(async (tx) => {
      const fleetVehicleId = await assertDriverAssignmentEligible(tx, driverProfile.id, request.id);
      const assignedAt = new Date();
      const assignment = await tx.deliveryRequest.updateMany({
        where: { id: request.id, status: 'REQUESTED', assignedDriverId: null },
        data: {
          assignedDriverId: driverProfile.id,
          assignedAt,
          status: 'ASSIGNED',
          chatEnabled: true,
          chatClosedAt: null,
        },
      });

      if (assignment.count !== 1) return null;
      const assigned = await tx.deliveryRequest.findUniqueOrThrow({ where: { id: request.id } });

      await tx.driverAssignment.create({
        data: { fleetVehicleId, deliveryRequestId: request.id, driverId: driverProfile.id, assignedAt },
      });

      await createSystemRequestMessage(tx, {
        deliveryRequestId: assigned.id,
        senderUserId: user.id,
        senderRole: user.role,
        messageText: DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
      });

      return assigned;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    if (!updated) return NextResponse.json({ success: false, error: 'Request is no longer available' }, { status: 409 });
    await afterResponse(() => sendBookingStatusEmail(updated.id, 'CONFIRMED'));
    return NextResponse.json({ success: true, request: updated });
  } catch (e) {
    if (e instanceof DriverAssignmentConflict) {
      return NextResponse.json({ success: false, error: e.message }, { status: 409 });
    }
    if (e instanceof DriverCapacityError) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 });
    }
    const message = e instanceof Error ? e.message : 'Server error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
