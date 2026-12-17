import { deliveryProgramActive } from '@/lib/delivery-activation';
export const runtime = 'nodejs';

import { randomUUID } from 'node:crypto';
import { bookingAddress, getBookingRoad, BookingRouteError } from '@/lib/booking-route';
import {
  buildOtwTrueJobSiteBusinessValidationAddress,
  syncOtwTrueEmployeeAccessForUser,
} from '@/lib/otw-true';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ServiceType } from '@prisma/client';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { calculateServiceMiles } from '@/lib/service-miles';
import { isServiceTypeAllowedForPlan } from '@/lib/service-miles-access';
import { signServiceMilesQuoteToken } from '@/lib/service-miles-quote-token';
import { getMembershipPlanPerks } from '@/lib/membership-perks';

const quoteSchema = z.object({
  serviceType: z.nativeEnum(ServiceType),
  scheduledStart: z.string().datetime(),
  pickupAddress: bookingAddress,
  dropoffAddress: bookingAddress,
  intermediateAddresses: z.array(bookingAddress).max(20).default([]),
  otwTrueBenefitType: z.enum(['FOOD_JOB_SITE', 'COMMUTE_RIDE', 'ROADSIDE_ASSIST']).optional(),
  waitMinutes: z.number().int().nonnegative().optional(),
  sitAndWait: z.boolean().optional(),
  numberOfStops: z.number().int().positive().optional(),
  returnOrExchange: z.boolean().optional(),
  cashHandling: z.boolean().optional(),
  peakHours: z.boolean().optional(),
  prioritySlot: z.boolean().optional(),
  preferredDriverId: z.string().min(1).optional(),
  lockToPreferred: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const parsed = quoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    if (!deliveryProgramActive(parsed.data.serviceType, parsed.data.otwTrueBenefitType)) {
      return NextResponse.json(
        { error: 'Operational booking unavailable for this service. Use the service request form.' },
        { status: 503 },
      );
    }

    const scheduledStart = new Date(parsed.data.scheduledStart);
    if (Number.isNaN(scheduledStart.getTime())) {
      return NextResponse.json({ error: 'Invalid scheduledStart' }, { status: 400 });
    }

    const prisma = getPrisma();
    const membership = await prisma.membershipSubscription.findUnique({
      where: { userId: user.id },
      include: { plan: true },
    });

    if (
      !membership ||
      membership.status !== 'ACTIVE' ||
      (membership.currentPeriodEnd && membership.currentPeriodEnd <= new Date())
    ) {
      return NextResponse.json({ error: 'Active membership required' }, { status: 403 });
    }

    const plan = membership.plan;
    if (!plan) {
      return NextResponse.json({ error: 'Membership plan not found' }, { status: 400 });
    }
    const planPerks = getMembershipPlanPerks(plan);

    const prioritySlot = parsed.data.prioritySlot ?? false;
    const preferredDriverId = parsed.data.preferredDriverId ?? null;
    const lockToPreferred = parsed.data.lockToPreferred ?? false;
    const numberOfStops = Math.max(1, Math.round(Math.max(1, parsed.data.numberOfStops ?? 1)));

    if (!planPerks.canUseMultiStop && numberOfStops > 1) {
      return NextResponse.json(
        { error: 'Multi-stop requests require an active OTW Elite or higher membership' },
        { status: 403 },
      );
    }
    if (!planPerks.canUseSitAndWait && parsed.data.sitAndWait) {
      return NextResponse.json(
        { error: 'Sit-and-wait requests are not enabled for this plan' },
        { status: 403 },
      );
    }
    if (!planPerks.canUseReturnOrExchange && parsed.data.returnOrExchange) {
      return NextResponse.json(
        { error: 'Returns and exchanges are not enabled for this plan' },
        { status: 403 },
      );
    }

    if (!planPerks.canUsePrioritySlot && (prioritySlot || preferredDriverId || lockToPreferred)) {
      return NextResponse.json(
        { error: 'Priority scheduling is not enabled for this plan' },
        { status: 403 },
      );
    }
    if (lockToPreferred && !preferredDriverId) {
      return NextResponse.json(
        { error: 'Preferred driver is required when locking' },
        { status: 400 },
      );
    }
    if (lockToPreferred && !planPerks.canLockPreferredDriver) {
      return NextResponse.json(
        { error: 'Preferred-driver lock is not enabled for this plan' },
        { status: 403 },
      );
    }
    if (preferredDriverId) {
      const exists = await prisma.driverProfile.findUnique({
        where: { id: preferredDriverId },
        select: { id: true },
      });
      if (!exists) {
        return NextResponse.json({ error: 'Preferred driver not found' }, { status: 400 });
      }
    }

    if (!isServiceTypeAllowedForPlan(plan.allowedServiceTypes, parsed.data.serviceType)) {
      return NextResponse.json(
        { error: `Service type ${parsed.data.serviceType} not allowed for this plan` },
        { status: 403 },
      );
    }

    if (parsed.data.cashHandling && !planPerks.canUseCashHandling) {
      return NextResponse.json(
        { error: 'Cash handling is not allowed for this plan' },
        { status: 403 },
      );
    }

    if (
      scheduledStart.getTime() <= Date.now() ||
      numberOfStops !== parsed.data.intermediateAddresses.length + 1
    ) {
      return NextResponse.json(
        { error: 'Select a future start time and enter each stop.' },
        { status: 400 },
      );
    }
    let destination = parsed.data.dropoffAddress;
    if (parsed.data.otwTrueBenefitType === 'FOOD_JOB_SITE') {
      const entitlement = await syncOtwTrueEmployeeAccessForUser(prisma, {
        userId: user.id,
        email: user.email,
      });
      if (!entitlement?.jobSiteBusiness)
        return NextResponse.json({ error: 'Linked job site required.' }, { status: 403 });
      destination = buildOtwTrueJobSiteBusinessValidationAddress(entitlement.jobSiteBusiness);
    }
    const addresses = [
      parsed.data.pickupAddress,
      ...parsed.data.intermediateAddresses,
      destination,
    ];
    const road = await getBookingRoad(addresses);
    const quotedAt = new Date();
    const quote = calculateServiceMiles({
      travelMinutes: road.travelMinutes,
      serviceType: parsed.data.serviceType,
      scheduledStart,
      quotedAt,
      waitMinutes: parsed.data.waitMinutes,
      sitAndWait: parsed.data.sitAndWait,
      numberOfStops,
      returnOrExchange: parsed.data.returnOrExchange,
      cashHandling: parsed.data.cashHandling,
      peakHours: parsed.data.peakHours,
      advanceDiscountMax: plan.advanceDiscountMax,
    });

    const quoteToken = signServiceMilesQuoteToken({
      v: 3,
      quoteId: randomUUID(),
      planId: plan.id,
      planVersion: plan.updatedAt.toISOString(),
      benefit: parsed.data.otwTrueBenefitType ?? null,
      addresses,
      road,
      userId: user.id,
      serviceType: parsed.data.serviceType,
      scheduledStart: scheduledStart.toISOString(),
      travelMinutes: road.travelMinutes,
      waitMinutes: parsed.data.waitMinutes ?? 0,
      sitAndWait: parsed.data.sitAndWait ?? false,
      numberOfStops,
      returnOrExchange: parsed.data.returnOrExchange ?? false,
      cashHandling: parsed.data.cashHandling ?? false,
      peakHours: parsed.data.peakHours ?? false,
      advanceDiscountMax: plan.advanceDiscountMax,
      prioritySlot,
      preferredDriverId,
      lockToPreferred,
      quotedAt: quotedAt.toISOString(),
    });

    return NextResponse.json(
      {
        quote,
        quotedAt,
        quoteToken,
        travelMinutes: road.travelMinutes,
        routeAddresses: road.stops.map((s) => s.address),
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof BookingRouteError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'Quote unavailable.' }, { status: 500 });
  }
}
