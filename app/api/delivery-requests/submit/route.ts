import { tryBookingAcknowledgement } from '@/lib/booking-acknowledgement-outbox';
import { ScheduledCapacityError } from '@/lib/scheduled-booking-capacity';
import { deliveryBookingAvailable, deliveryBookingAvailableFor, deliveryProgramActive } from '@/lib/delivery-activation';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { OverageBillingMode, ServiceType } from '@prisma/client';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { DEFAULT_SCHEDULE_WINDOW_MINUTES, submitDeliveryRequest } from '@/lib/delivery-submit';
import { verifyServiceMilesQuoteToken } from '@/lib/service-miles-quote-token';
import { getActiveSubscriptionUncached } from '@/lib/membership';
import { resolveDeliveryPaymentPreferenceByPlan } from '@/lib/membership-perks';
import {
  buildOtwTrueJobSiteBusinessValidationAddress,
  syncOtwTrueEmployeeAccessForUser,
} from '@/lib/otw-true';
import { bookingAttempt, BookingConflict } from '@/lib/booking-replay';
import { bookingAddress } from '@/lib/booking-route';

export const runtime = 'nodejs';

const submitSchema = z.object({
  serviceType: z.nativeEnum(ServiceType),
  pickupAddress: bookingAddress,
  dropoffAddress: bookingAddress,
  intermediateAddresses: z.array(bookingAddress).max(20).default([]),
  notes: z.string().optional(),
  scheduledStart: z.string().datetime(),
  travelMinutes: z.number().int().nonnegative(),
  waitMinutes: z.number().int().nonnegative().optional(),
  sitAndWait: z.boolean().optional(),
  numberOfStops: z.number().int().positive().optional(),
  returnOrExchange: z.boolean().optional(),
  cashHandling: z.boolean().optional(),
  peakHours: z.boolean().optional(),
  prioritySlot: z.boolean().optional(),
  preferredDriverId: z.string().min(1).optional(),
  lockToPreferred: z.boolean().optional(),
  quoteToken: z.string().min(10).max(100000),
  payWithMiles: z.boolean().optional(),
  paymentPreference: z.enum(['INSTANT', 'MONTHLY']).optional(),
  otwTrueBenefitType: z.enum(['FOOD_JOB_SITE', 'COMMUTE_RIDE', 'ROADSIDE_ASSIST']).optional(),
  isScheduled: z.literal(true).default(true),
  recurringOccurrenceId: z.string().min(1).max(100).optional(),
  scheduledFor: z.string().datetime().optional(),
  scheduleWindowMinutes: z.number().int().min(5).max(180).optional(),
});

export async function POST(req: Request) {
  if (!deliveryBookingAvailable()) {
    return NextResponse.json(
      { error: 'Service activation pending. No payment or operational booking is available.' },
      { status: 503 },
    );
  }
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!deliveryBookingAvailableFor(user.email)) {
      return NextResponse.json({ error: 'Synthetic booking requires a test customer.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = submitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    if (!deliveryProgramActive(parsed.data.serviceType, parsed.data.otwTrueBenefitType)) {
      return NextResponse.json(
        { error: 'Operational booking unavailable for this service. Use the service request form.' },
        { status: 503 },
      );
    }

    const prisma = getPrisma();
    const otwTrueEntitlement = await syncOtwTrueEmployeeAccessForUser(prisma, {
      userId: user.id,
      email: user.email,
    });
    const activeSubscription = await getActiveSubscriptionUncached(user.id);
    const requestedPreference =
      parsed.data.paymentPreference ??
      (parsed.data.payWithMiles === true
        ? 'MONTHLY'
        : parsed.data.payWithMiles === false
          ? 'INSTANT'
          : undefined);
    const paymentPreference = resolveDeliveryPaymentPreferenceByPlan(
      activeSubscription?.plan,
      requestedPreference,
    );
    const overageBillingModeOverride =
      paymentPreference === 'MONTHLY' ? OverageBillingMode.INVOICE : OverageBillingMode.INSTANT;

    const scheduledStart = new Date(parsed.data.scheduledStart);
    if (Number.isNaN(scheduledStart.getTime())) {
      return NextResponse.json({ error: 'Invalid scheduledStart' }, { status: 400 });
    }
    const isScheduled = parsed.data.isScheduled === true;
    let scheduledFor: Date | null = null;
    if (isScheduled) {
      const candidate = parsed.data.scheduledFor
        ? new Date(parsed.data.scheduledFor)
        : scheduledStart;
      if (Number.isNaN(candidate.getTime())) {
        return NextResponse.json({ error: 'Invalid scheduledFor' }, { status: 400 });
      }
      if (candidate.getTime() <= Date.now()) {
        return NextResponse.json({ error: 'scheduledFor must be in the future' }, { status: 400 });
      }
      scheduledFor = candidate;
    }
    const scheduleWindowMinutes = Number.isFinite(parsed.data.scheduleWindowMinutes)
      ? Math.min(180, Math.max(5, Math.round(Number(parsed.data.scheduleWindowMinutes))))
      : DEFAULT_SCHEDULE_WINDOW_MINUTES;

    let destination = parsed.data.dropoffAddress;
    if (parsed.data.otwTrueBenefitType === 'FOOD_JOB_SITE') {
      if (!otwTrueEntitlement?.jobSiteBusiness)
        return NextResponse.json({ error: 'Linked job site required.' }, { status: 403 });
      destination = buildOtwTrueJobSiteBusinessValidationAddress(
        otwTrueEntitlement.jobSiteBusiness,
      );
    }
    let payload;
    try {
      payload = verifyServiceMilesQuoteToken(parsed.data.quoteToken);
    } catch {
      return NextResponse.json({ error: 'Invalid quote. Please re-quote.' }, { status: 400 });
    }
    if (payload.v !== 3)
      return NextResponse.json({ error: 'Please obtain a new road quote.' }, { status: 409 });
    if (payload.userId !== user.id) {
      return NextResponse.json({ error: 'Quote token is not for this user' }, { status: 403 });
    }

    const { prioritySlot, preferredDriverId, lockToPreferred, road } = payload;
    const addresses = [
      parsed.data.pickupAddress,
      ...parsed.data.intermediateAddresses,
      destination,
    ];
    if (
      scheduledStart.getTime() <= Date.now() ||
      (scheduledFor && scheduledFor.getTime() !== scheduledStart.getTime()) ||
      JSON.stringify(addresses) !== JSON.stringify(payload.addresses) ||
      (parsed.data.otwTrueBenefitType ?? null) !== payload.benefit ||
      road.travelMinutes !== payload.travelMinutes ||
      road.stops.length !== payload.numberOfStops + 1
    ) {
      return NextResponse.json(
        { error: 'Route or schedule changed. Please re-quote.' },
        { status: 409 },
      );
    }
    const expectedScheduledStart = new Date(payload.scheduledStart);
    if (
      payload.serviceType !== parsed.data.serviceType ||
      expectedScheduledStart.toISOString() !== scheduledStart.toISOString() ||
      payload.travelMinutes !== parsed.data.travelMinutes ||
      payload.waitMinutes !== (parsed.data.waitMinutes ?? 0) ||
      payload.sitAndWait !== (parsed.data.sitAndWait ?? false) ||
      payload.numberOfStops !== (parsed.data.numberOfStops ?? 1) ||
      payload.returnOrExchange !== (parsed.data.returnOrExchange ?? false) ||
      payload.cashHandling !== (parsed.data.cashHandling ?? false) ||
      payload.peakHours !== (parsed.data.peakHours ?? false) ||
      prioritySlot !== (parsed.data.prioritySlot ?? false) ||
      preferredDriverId !== (parsed.data.preferredDriverId ?? null) ||
      lockToPreferred !== (parsed.data.lockToPreferred ?? false)
    ) {
      return NextResponse.json(
        { error: 'Quote token does not match submission inputs' },
        { status: 400 },
      );
    }

    const quotedAt = new Date(payload.quotedAt);
    const ageMs = Date.now() - quotedAt.getTime();
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 20 * 60 * 1000) {
      return NextResponse.json({ error: 'Quote expired. Please re-quote.' }, { status: 409 });
    }

    const occurrenceId = parsed.data.recurringOccurrenceId;
    if (occurrenceId && payload.benefit) {
      return NextResponse.json({ error: 'Employee benefits require a separate booking.' }, { status: 409 });
    }
    const booking = occurrenceId ? bookingAttempt('recurring', occurrenceId, {
      addresses, serviceType: parsed.data.serviceType, scheduledStart: scheduledStart.toISOString(), scheduleWindowMinutes,
      waitMinutes: payload.waitMinutes, sitAndWait: payload.sitAndWait, cashHandling: payload.cashHandling,
      returnOrExchange: payload.returnOrExchange, peakHours: payload.peakHours, paymentPreference,
      prioritySlot, preferredDriverId, lockToPreferred, notes: parsed.data.notes ?? null,
    }) : { idempotencyKey: `quote:${payload.quoteId}` };

    const result = await submitDeliveryRequest({
      userId: user.id,
      serviceType: parsed.data.serviceType,

      road,
      quotedPlan: { id: payload.planId, version: payload.planVersion },
      notes: parsed.data.notes,
      scheduledStart,
      scheduledFor,
      isScheduled,
      scheduleWindowMinutes,
      waitMinutes: parsed.data.waitMinutes,
      sitAndWait: parsed.data.sitAndWait,
      returnOrExchange: parsed.data.returnOrExchange,
      cashHandling: parsed.data.cashHandling,
      peakHours: parsed.data.peakHours,
      prioritySlot,
      preferredDriverId: preferredDriverId ?? undefined,
      lockToPreferred,
      ...booking,
      recurringOccurrence: occurrenceId ? { id: occurrenceId, addresses } : undefined,
      payWithMiles: true,
      overageBillingModeOverride,
      quotedAt,
      otwTrueBenefitType: parsed.data.otwTrueBenefitType,
    });

    const deliveryFeeCents = Number.isFinite(result.request.deliveryFeeCents)
      ? Math.max(0, Math.round(Number(result.request.deliveryFeeCents)))
      : 0;
    const deliveryPaymentRequired =
      paymentPreference !== 'MONTHLY' &&
      deliveryFeeCents > 0 &&
      result.request.deliveryFeePaid !== true;

    const deliveryPaymentIntentId = result.request.deliveryPaymentIntentId ?? null;
    const deliveryClientSecret: string | null = null;

    const paymentRequired = result.paymentRequired || deliveryPaymentRequired;

    if (result.request.paymentRequired !== paymentRequired) {
      const prisma = getPrisma();
      await prisma.deliveryRequest.update({
        where: { id: result.request.id },
        data: { paymentRequired },
      });
    }

    if (!result.replayed) await tryBookingAcknowledgement(result.request.id);

    return NextResponse.json(
      {
        id: result.request.id,
        paymentPreference,
        paymentRequired,
        deliveryPaymentRequired,
        deliveryFeeCents: result.request.deliveryFeeCents,
        deliveryPaymentIntentId,
        deliveryClientSecret,
        overageMiles: result.overageMiles,
        overageCents: result.overageCents,
        overageBillingMode: result.overageBillingMode,
        overagePaymentIntentId: result.overagePaymentIntentId,
        overageClientSecret: result.overageClientSecret,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ScheduledCapacityError) return NextResponse.json({ error: error.message }, { status: error.status });
    const message = error instanceof Error ? error.message : 'Server error';
    const normalizedMessage = message.toLowerCase();
    let status = error instanceof BookingConflict ? 409 : 400;

    if (normalizedMessage.includes('unauthorized')) {
      status = 401;
    } else if (normalizedMessage.includes('forbidden')) {
      status = 403;
    } else if (normalizedMessage.includes('not found')) {
      status = 404;
    } else if (normalizedMessage.includes('expired')) {
      status = 409;
    }

    return NextResponse.json({ error: message }, { status });
  }
}
