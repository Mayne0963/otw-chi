import { DELIVERY_DISPATCH_INACTIVE, deliveryDispatchActive } from './delivery-activation';
import { DeliveryRequestStatus, DriverEarningStatus, Prisma, Role } from '@prisma/client';
import { calculateDriverPayCents } from './driver-pay';
import { assertDriverAssignmentCapacity, lockDriverProfile } from './driver-assignment';
import {
  DISPATCH_PAYMENT_REQUIRED_ERROR,
  isDispatchBlockedByPayment,
} from './request-payment';
import {
  createSystemRequestMessage,
  DELIVERED_CHAT_CLOSED_MESSAGE,
  DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
} from './request-chat';

type PrismaLikeClient = {
  $transaction: <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: { isolationLevel: Prisma.TransactionIsolationLevel }) => Promise<T>;
};

export async function acceptDeliveryRequest(requestId: string, driverId: string, client: PrismaLikeClient) {
  return await client.$transaction(async (tx) => {
    const request = await tx.deliveryRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        status: true,
        assignedDriverId: true,
        serviceType: true,
        otwTrueBenefitType: true,
        quoteBreakdown: true,
        userId: true,
        paymentRequired: true,
        deliveryFeePaid: true,
        deliveryFeeCents: true,
        overageBillingMode: true,
        overageMiles: true,
        overageStatus: true,
        dispatchAt: true,
      },
    });
    const driverProfile = await tx.driverProfile.findUnique({
      where: { id: driverId },
      select: { id: true, userId: true },
    });

    if (!request) throw new Error('Request not found');
    if (!driverProfile) throw new Error('Driver not found');
    if (request.status !== DeliveryRequestStatus.REQUESTED || request.assignedDriverId) {
      throw new Error('Request is not available for acceptance');
    }
    if (!deliveryDispatchActive(request)) throw new Error(DELIVERY_DISPATCH_INACTIVE);
    if (isDispatchBlockedByPayment(request)) {
      throw new Error(DISPATCH_PAYMENT_REQUIRED_ERROR);
    }
    if (request.dispatchAt && request.dispatchAt.getTime() > Date.now()) {
      throw new Error('Request is scheduled and not dispatchable yet');
    }
    if (
      request.overageBillingMode === 'INSTANT' &&
      request.overageMiles > 0 &&
      request.overageStatus !== 'PAID'
    ) {
      throw new Error('Request overage payment is not settled yet');
    }
    if (request.userId === driverProfile.userId) {
      throw new Error('Drivers cannot accept their own requests');
    }
    await assertDriverAssignmentCapacity(tx, driverId, requestId);

    const now = new Date();
    const breakdown = request.quoteBreakdown as unknown as {
      dispatchPreferences?: {
        preferredDriverId?: string | null;
        lockToPreferred?: boolean;
        lockExpiresAtIso?: string | null;
      };
    } | null;
    const preferredDriverId = breakdown?.dispatchPreferences?.preferredDriverId ?? null;
    const lockToPreferred = Boolean(breakdown?.dispatchPreferences?.lockToPreferred);
    const lockExpiresAtIso = breakdown?.dispatchPreferences?.lockExpiresAtIso ?? null;
    if (lockToPreferred && preferredDriverId && lockExpiresAtIso) {
      const expires = new Date(lockExpiresAtIso);
      if (!Number.isNaN(expires.getTime()) && now.getTime() < expires.getTime() && driverId !== preferredDriverId) {
        throw new Error('Request is reserved for a preferred driver');
      }
    }

    const assignment = await tx.deliveryRequest.updateMany({
      where: { id: requestId, status: DeliveryRequestStatus.REQUESTED, assignedDriverId: null },
      data: {
        status: DeliveryRequestStatus.ASSIGNED,
        assignedDriverId: driverId,
        assignedAt: now,
        chatEnabled: true,
        chatClosedAt: null,
      },
    });

    if (assignment.count !== 1) throw new Error('Request is not available for acceptance');
    const updatedRequest = await tx.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });

    await createSystemRequestMessage(tx, {
      deliveryRequestId: updatedRequest.id,
      senderUserId: driverProfile.userId,
      senderRole: Role.DRIVER,
      messageText: DRIVER_ASSIGNED_CHAT_OPEN_MESSAGE,
    });

    const existingOpenLog = await tx.driverTimeLog.findFirst({
      where: { deliveryRequestId: requestId, driverId, endTime: null },
      select: { id: true },
    });
    if (!existingOpenLog) {
      await tx.driverTimeLog.create({
        data: {
          driverId,
          deliveryRequestId: requestId,
          startTime: now,
        },
      });
    }

    await tx.driverAssignment.create({
      data: {
        deliveryRequestId: requestId,
        driverId,
        assignedAt: now,
      },
    });

    return updatedRequest;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export class DeliveryLifecycleConflict extends Error {}

async function lockDeliveryRequest(tx: Prisma.TransactionClient, requestId: string) {
  await tx.$queryRaw`SELECT "id" FROM "DeliveryRequest" WHERE "id" = ${requestId} FOR UPDATE`;
}

export async function markDriverArrived(requestId: string, driverId: string, client: PrismaLikeClient) {
  return await client.$transaction(async (tx) => {
    await lockDeliveryRequest(tx, requestId);
    const request = await tx.deliveryRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) throw new DeliveryLifecycleConflict('Request not found');
    if (request.assignedDriverId !== driverId) throw new DeliveryLifecycleConflict('Not assigned to this driver');
    if (request.status === DeliveryRequestStatus.PICKED_UP && request.arrivedAt) return request;
    if (request.status !== DeliveryRequestStatus.ASSIGNED) throw new DeliveryLifecycleConflict('Request is not in assigned state');
    if (!deliveryDispatchActive(request)) throw new DeliveryLifecycleConflict(DELIVERY_DISPATCH_INACTIVE);
    if (request.arrivedAt) throw new DeliveryLifecycleConflict('Driver already marked arrived');

    const now = new Date();

    const updatedRequest = await tx.deliveryRequest.update({
      where: { id: requestId },
      data: {
        status: DeliveryRequestStatus.PICKED_UP,
        arrivedAt: now,
      },
    });

    const existingOpenLog = await tx.driverTimeLog.findFirst({
      where: { deliveryRequestId: requestId, driverId, endTime: null },
      select: { id: true, startTime: true },
    });
    if (!existingOpenLog) {
      const startTime = request.assignedAt ?? now;
      await tx.driverTimeLog.create({
        data: {
          driverId,
          deliveryRequestId: requestId,
          startTime,
        },
      });
    }

    return updatedRequest;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function markDriverDepartedPickup(requestId: string, driverId: string, client: PrismaLikeClient) {
  return await client.$transaction(async (tx) => {
    await lockDeliveryRequest(tx, requestId);
    const request = await tx.deliveryRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) throw new DeliveryLifecycleConflict('Request not found');
    if (request.assignedDriverId !== driverId) throw new DeliveryLifecycleConflict('Not assigned to this driver');
    if (request.status === DeliveryRequestStatus.EN_ROUTE && request.actualWaitMinutes != null) return request;
    if (request.status !== DeliveryRequestStatus.PICKED_UP) throw new DeliveryLifecycleConflict('Request is not in picked up state');
    if (!request.arrivedAt) throw new DeliveryLifecycleConflict('Driver arrival time not recorded');

    const now = new Date();
    // Calculate wait time: difference between arrival and departure (now)
    const waitTimeMs = now.getTime() - request.arrivedAt.getTime();
    let actualWaitMinutes = Math.ceil(waitTimeMs / (1000 * 60));
    
    // Enforce 10-minute minimum wait time (floor)
    const MIN_WAIT_MINUTES = 10;
    actualWaitMinutes = Math.max(MIN_WAIT_MINUTES, actualWaitMinutes);

    const updatedRequest = await tx.deliveryRequest.update({
      where: { id: requestId },
      data: {
        status: DeliveryRequestStatus.EN_ROUTE,
        actualWaitMinutes,
      },
    });

    return updatedRequest;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function completeDeliveryRequest(requestId: string, driverId: string, client: PrismaLikeClient) {
  return await client.$transaction(async (tx) => {
    // Assignment locks the driver before touching the order. Follow that order here too.
    if (!(await lockDriverProfile(tx, driverId))) throw new DeliveryLifecycleConflict('Driver not found');
    await lockDeliveryRequest(tx, requestId);
    const request = await tx.deliveryRequest.findUnique({
      where: { id: requestId },
      include: {
        timeLogs: {
          where: { driverId, endTime: null },
        },
      },
    });

    const driver = await tx.driverProfile.findUnique({
      where: { id: driverId },
      include: { user: true },
    });

    if (!request) throw new DeliveryLifecycleConflict('Request not found');
    if (!driver) throw new DeliveryLifecycleConflict('Driver not found');
    if (request.assignedDriverId !== driverId) throw new DeliveryLifecycleConflict('Not assigned to this driver');
    if (request.status === DeliveryRequestStatus.DELIVERED && request.completedAt) {
      const previous = await tx.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });
      return { request: previous, pay: null };
    }
    if (!request.arrivedAt) throw new DeliveryLifecycleConflict('Cannot complete before arriving');
    if (request.completedAt) throw new DeliveryLifecycleConflict('Already completed');
    if (request.status !== DeliveryRequestStatus.PICKED_UP && request.status !== DeliveryRequestStatus.EN_ROUTE) {
      throw new DeliveryLifecycleConflict('Request is not in a completable state');
    }

    const openLog = request.timeLogs[0];
    if (!openLog) throw new DeliveryLifecycleConflict('No active time log found for pay calculation');

    const now = new Date();
    const durationMs = now.getTime() - openLog.startTime.getTime();
    const activeMinutes = Math.ceil(durationMs / (1000 * 60));

    await tx.driverTimeLog.update({
      where: { id: openLog.id },
      data: {
        endTime: now,
        activeMinutes,
      },
    });

    const tipsCents = typeof request.tipCents === 'number' && Number.isFinite(request.tipCents) ? request.tipCents : 0;
    const bonusEligible = request.customerRating === 5 && !request.complaintFlag && driver.bonusEnabled;

    const serviceMiles = request.serviceMilesFinal;
    if (typeof serviceMiles !== 'number' || !Number.isFinite(serviceMiles) || serviceMiles <= 0) {
      throw new DeliveryLifecycleConflict('Missing Service Miles for request payout calculation');
    }

    const membership = await tx.membershipSubscription.findUnique({
      where: { userId: request.userId },
      include: { plan: true },
    });
    const planName = membership?.plan?.name ?? '';
    const estimatedMinutes = typeof request.estimatedMinutes === 'number' ? request.estimatedMinutes : 0;
    const onTimeEligible = estimatedMinutes > 0 ? activeMinutes <= estimatedMinutes + 10 : false;
    const earlyEligible = estimatedMinutes > 0 ? activeMinutes <= Math.max(1, estimatedMinutes - 5) : false;

    const {
      milePayCents,
      waitBonusCents,
      cashBonusCents,
      businessBonusCents,
      bonusPayCents,
      performanceBonusCents,
      speedBonusCents,
      hourlyPayCents,
      tipsCents: normalizedTipsCents,
      totalPayCents,
      rateCentsPerServiceMile,
      hourlyRateCents,
    } = calculateDriverPayCents({
      driverTier: driver.tierLevel,
      activeMinutes,
      tipsCents,
      serviceMiles,
      deliveryFeeCents: request.deliveryFeeCents ?? undefined,
      bonusEligible,
      planName,
      hourlyRateCents: driver.hourlyRateCents > 0 ? driver.hourlyRateCents : undefined,
      bonus5StarCents: driver.bonus5StarCents > 0 ? driver.bonus5StarCents : undefined,
      onTimeEligible,
      earlyEligible,
    });

    const existingEarnings = await tx.driverEarnings.findUnique({
      where: {
        driverId: driver.userId,
      },
    });

    if (existingEarnings) {
      await tx.driverEarnings.update({
        where: {
          driverId: driver.userId,
        },
        data: {
          amount: { increment: totalPayCents },
          amountCents: { increment: totalPayCents },
          tipCents: { increment: tipsCents },
          status: DriverEarningStatus.available,
        },
      });
    } else {
      await tx.driverEarnings.create({
        data: {
          driverId: driver.userId,
          amount: totalPayCents,
          amountCents: totalPayCents,
          tipCents: tipsCents,
          status: DriverEarningStatus.available,
        },
      });
    }

    const updatedRequest = await tx.deliveryRequest.update({
      where: { id: requestId },
      data: {
        status: DeliveryRequestStatus.DELIVERED,
        completedAt: now,
        chatEnabled: false,
        chatClosedAt: request.chatClosedAt ?? now,
      },
    });

    if (!request.chatClosedAt) {
      await createSystemRequestMessage(tx, {
        deliveryRequestId: updatedRequest.id,
        senderUserId: driver.userId,
        senderRole: Role.DRIVER,
        messageText: DELIVERED_CHAT_CLOSED_MESSAGE,
      });
    }

    const rawMetrics = (driver.performanceMetrics ?? {}) as Record<string, unknown>;
    const completedJobs = typeof rawMetrics.completedJobs === 'number' ? rawMetrics.completedJobs : 0;
    const onTimeCount = typeof rawMetrics.onTimeCount === 'number' ? rawMetrics.onTimeCount : 0;
    const fiveStarCount = typeof rawMetrics.fiveStarCount === 'number' ? rawMetrics.fiveStarCount : 0;
    const complaintCount = typeof rawMetrics.complaintCount === 'number' ? rawMetrics.complaintCount : 0;
    const earlyCount = typeof rawMetrics.earlyCount === 'number' ? rawMetrics.earlyCount : 0;
    const ratingSum = typeof rawMetrics.ratingSum === 'number' ? rawMetrics.ratingSum : 0;
    const ratingCount = typeof rawMetrics.ratingCount === 'number' ? rawMetrics.ratingCount : 0;
    const cancelRateRolling = typeof rawMetrics.cancelRateRolling === 'number' ? rawMetrics.cancelRateRolling : 0;

    const ratingValue =
      typeof request.customerRating === 'number' && Number.isFinite(request.customerRating) ? request.customerRating : null;
    const nextRatingSum = ratingSum + (ratingValue ?? 0);
    const nextRatingCount = ratingCount + (ratingValue === null ? 0 : 1);
    const nextAvgRating = nextRatingCount > 0 ? nextRatingSum / nextRatingCount : 0;
    const nextMetrics: Record<string, unknown> = {
      ...rawMetrics,
      completedJobs: completedJobs + 1,
      onTimeCount: onTimeCount + (onTimeEligible ? 1 : 0),
      fiveStarCount: fiveStarCount + (request.customerRating === 5 ? 1 : 0),
      complaintCount: complaintCount + (request.complaintFlag ? 1 : 0),
      earlyCount: earlyCount + (earlyEligible ? 1 : 0),
      ratingSum: nextRatingSum,
      ratingCount: nextRatingCount,
      avgRatingRolling: nextAvgRating,
      onTimeRateRolling: completedJobs + 1 > 0 ? (onTimeCount + (onTimeEligible ? 1 : 0)) / (completedJobs + 1) : 0,
      cancelRateRolling,
      flagsCount: complaintCount + (request.complaintFlag ? 1 : 0),
    };
    await tx.driverProfile.update({
      where: { id: driverId },
      data: {
        rating: nextAvgRating,
        performanceMetrics: nextMetrics as Prisma.InputJsonValue,
      },
    });

    return {
      request: updatedRequest,
      pay: {
        activeMinutes,
        serviceMiles,
        hourlyRateCents,
        rateCentsPerServiceMile,
        milePayCents,
        hourlyPayCents,
        waitBonusCents,
        cashBonusCents,
        businessBonusCents,
        bonusPayCents,
        performanceBonusCents,
        speedBonusCents,
        tipsCents: normalizedTipsCents,
        totalPayCents,
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
