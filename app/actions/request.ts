'use server';

import { tryBookingAcknowledgement } from '@/lib/booking-acknowledgement-outbox';
import { deliveryBookingAvailable, deliveryBookingAvailableFor, deliveryProgramActive } from '@/lib/delivery-activation';
import { z } from 'zod';
import { bookingAttempt,createFeeBooking,findBooking } from '@/lib/booking-replay';
import { getPrisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth/roles';
import {
  getActiveSubscriptionUncached,
  getMembershipBenefits,
  getPlanCodeFromSubscription,
} from '@/lib/membership';
import { resolveDeliveryPaymentPreferenceByPlan } from '@/lib/membership-perks';
import { calculatePriceBreakdownCents } from '@/lib/pricing';
import { cancelDeliveryRequest, submitDeliveryRequest } from '@/lib/delivery-submit';
import { purgeExpiredPickupPassForRequest } from '@/lib/pickup-pass';
import { bookingLocations, getBookingRoad } from "@/lib/booking-route";
import { buildOtwTrueJobSiteBusinessValidationAddress, syncOtwTrueEmployeeAccessForUser, isOtwTrueBenefitType } from '@/lib/otw-true';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { sendZapierWebhook } from '@/lib/services/zapier';

import {
  DeliveryRequestStatus,
  OverageBillingMode,
  ServiceMilesTransactionType,
  ServiceType,
} from '@prisma/client';

export async function cancelOrderAction(orderId: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error('Unauthorized');

  const prisma = getPrisma();

  // Try to find as DeliveryRequest first
  const deliveryRequest = await prisma.deliveryRequest.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      userId: true,
      status: true,
    },
  });

  if (deliveryRequest) {
    if (deliveryRequest.userId !== user.id) {
      throw new Error('Unauthorized');
    }
    const cancellableStatuses: DeliveryRequestStatus[] = [
      DeliveryRequestStatus.REQUESTED,
      DeliveryRequestStatus.ASSIGNED,
      DeliveryRequestStatus.PICKED_UP,
      DeliveryRequestStatus.EN_ROUTE,
    ];
    if (!cancellableStatuses.includes(deliveryRequest.status)) {
      throw new Error('Order cannot be canceled in current status');
    }

    await cancelDeliveryRequest(orderId, user.id, user);
    revalidatePath(`/order/${orderId}`);
    revalidatePath(`/requests/${orderId}`);
    revalidatePath('/requests');
    revalidatePath(`/track/${orderId}`);
    revalidatePath('/dashboard');
    return { success: true };
  }

  throw new Error('Order not found');
}



export type UserRequestListItem = {
  id: string;
  kind: 'ORDER';
  serviceType: ServiceType;
  pickup: string;
  dropoff: string;
  status: DeliveryRequestStatus | 'CANCELLED';
  costCents: number | null;
  serviceMilesPaid: number | null;
  paidWithServiceMilesOnly: boolean;
  createdAt: Date;
  href: string;
};

export async function createRequestAction(formData: FormData) {
  if (!deliveryBookingAvailable()) throw new Error('Operational booking unavailable. Use the service request form.');
  const requestedPickup = String(formData.get('pickup') ?? '');
  let destination = String(formData.get('dropoff') ?? '');
  const st = String(formData.get('serviceType') ?? 'FOOD').toUpperCase();
  const notes = String(formData.get('notes') ?? '');
  const paymentPreferenceInput = String(formData.get('paymentPreference') ?? '')
    .trim()
    .toUpperCase();
  // Validate service type
  const serviceType = (['FOOD', 'STORE', 'FRAGILE', 'CONCIERGE', 'RIDE'].includes(st) ? st : 'FOOD') as ServiceType;
  const requestedOtwTrueBenefit = String(formData.get('otwTrueBenefitType') ?? '').trim().toUpperCase();
  const otwTrueBenefitType = isOtwTrueBenefitType(requestedOtwTrueBenefit)
    ? requestedOtwTrueBenefit
    : undefined;

  if (!deliveryProgramActive(serviceType, otwTrueBenefitType)) {
    throw new Error('Operational booking unavailable for this service. Use the service request form.');
  }

  const user = await getCurrentUser();
  if (!user) throw new Error('Unauthorized');
  if (!deliveryBookingAvailableFor(user.email)) throw new Error('Synthetic booking requires a test customer');
  
  const prisma = getPrisma();
  let customerPhone = '';
  try {
    const profile = await prisma.customerProfile.findUnique({
      where: { userId: user.id },
      select: { phone: true },
    });
    customerPhone = profile?.phone ?? '';
  } catch {
    customerPhone = '';
  }

  const attempt=bookingAttempt('form',z.string().uuid().parse(formData.get('bookingId')),
    {requestedPickup,destination,serviceType,notes,otwTrueBenefitType,paymentPreferenceInput});
  const previous=await findBooking(user.id,attempt);
  const resume=(row:{paymentRequired:boolean;id:string})=>redirect(row.paymentRequired?`/pay/${row.id}`:`/request/${row.id}`);
  if(previous) return resume(previous.request);
  const entitlement = await syncOtwTrueEmployeeAccessForUser(prisma, {
    userId: user.id,
    email: user.email,
  });
  if (otwTrueBenefitType === 'FOOD_JOB_SITE') {
    if (!entitlement?.jobSiteBusiness) throw new Error('A linked job site is required.');
    destination = buildOtwTrueJobSiteBusinessValidationAddress(entitlement.jobSiteBusiness);
  }
  const road = await getBookingRoad([requestedPickup,destination]);
  const {pickupLocation,dropoffLocation,routeStops}=bookingLocations(road);
  const {address:pickup,lat:pickupLat,lng:pickupLng}=pickupLocation;
  const {address:dropoff,lat:dropoffLat,lng:dropoffLng}=dropoffLocation;
  const miles=road.serviceMiles;
  const milesEstimate=Math.max(1,Math.round(miles));

  // Get membership benefits
  const sub = await getActiveSubscriptionUncached(user.id);
  const planCode = getPlanCodeFromSubscription(sub);
  const membershipBenefits = getMembershipBenefits(planCode);
  const billingMode = sub?.plan?.overageBillingMode ?? OverageBillingMode.INSTANT;
  const paymentPreference = resolveDeliveryPaymentPreferenceByPlan(
    sub?.plan,
    paymentPreferenceInput === 'MONTHLY' ? 'MONTHLY' : paymentPreferenceInput === 'INSTANT' ? 'INSTANT' : undefined,
  );
  const overageBillingModeOverride =
    paymentPreference === 'MONTHLY' ? OverageBillingMode.INVOICE : OverageBillingMode.INSTANT;

  // Calculate cost with membership discount
  const pricing = calculatePriceBreakdownCents({
    miles,
    serviceType: serviceType as 'FOOD' | 'STORE' | 'FRAGILE' | 'CONCIERGE' | 'RIDE',
    discount: membershipBenefits.discount,
    waiveServiceFee: membershipBenefits.waiveServiceFee,
  });
  const finalPriceDollars = pricing.discountedBaseCents / 100;
  const paymentRequired = paymentPreference !== 'MONTHLY' && pricing.totalCents > 0;
  const hasBillableDeliveryFee = pricing.totalCents > 0;
  const deliveryFeePaid = hasBillableDeliveryFee ? false : true;

  // Award NIP based on membership multiplier
  const nipEarned = Math.round(finalPriceDollars * membershipBenefits.nipMultiplier);

  const hasActivePlan = Boolean(sub?.plan);
  if (!hasActivePlan && (otwTrueBenefitType === 'COMMUTE_RIDE' || otwTrueBenefitType === 'ROADSIDE_ASSIST')) {
    throw new Error('Active membership required for this benefit.');
  }

  const booking = hasActivePlan
    ? await submitDeliveryRequest({
        ...attempt,
        userId: user.id,
        serviceType,
        notes: notes || undefined,
        scheduledStart: new Date(Date.now() + 30 * 60 * 1000),

        road,
        tariff: pricing,
        waitMinutes: 0,
        sitAndWait: false,

        returnOrExchange: false,
        cashHandling: false,
        peakHours: false,
        payWithMiles: true,
        overageBillingModeOverride,
        deliveryFeeCents: pricing.totalCents,
        otwTrueBenefitType,
      })
    : await createFeeBooking(attempt, {
          userId: user.id,
          pickupAddress: pickup,
          dropoffAddress: dropoff,
          serviceType,
          notes: notes || null,
          status: DeliveryRequestStatus.REQUESTED,
          serviceMilesFinal: milesEstimate,
          quoteBreakdown: {routeStops, road, tariff: pricing},
          deliveryFeeCents: pricing.totalCents, // Store in cents
          deliveryFeePaid,
          paymentRequired,
          overageBillingMode: billingMode,
      });
  const created=booking.request;
  if(booking.replayed) return resume(created);
  await tryBookingAcknowledgement(created.id);

  let effectivePaymentRequired = hasActivePlan
    ? Boolean(created.paymentRequired)
    : paymentRequired;

  const createdDeliveryFeeCents = Number.isFinite(created.deliveryFeeCents)
    ? Math.max(0, Math.round(Number(created.deliveryFeeCents)))
    : 0;
  const deliveryPaymentRequired =
    paymentPreference !== 'MONTHLY' &&
    createdDeliveryFeeCents > 0 &&
    created.deliveryFeePaid !== true;

  if (deliveryPaymentRequired) {
    effectivePaymentRequired = true;
  }

  if (created.paymentRequired !== effectivePaymentRequired) {
    await prisma.deliveryRequest.update({
      where: { id: created.id },
      data: {
        paymentRequired: effectivePaymentRequired,
      },
    });
  }

  // Award NIP to user
  try {
    await prisma.nipTransaction.create({
      data: {
        userId: user.id,
        amount: nipEarned,
        reason: 'REQUEST_REWARD',
        refId: created.id,
      },
    });
  } catch {
    await prisma.nIPLedger.create({
      data: {
        userId: user.id,
        amount: nipEarned,
        type: 'REQUEST_REWARD',
      },
    });
  }

  const jobRequest = {
    pickupAddress: pickup,
    dropoffAddress: dropoff,
    serviceType,
    notes,
    paymentPreference: paymentPreferenceInput,
    milesInput: null,
    milesComputed: miles,
    milesEstimate,
    pickupLat: Number.isFinite(pickupLat) ? pickupLat : null,
    pickupLng: Number.isFinite(pickupLng) ? pickupLng : null,
    dropoffLat: Number.isFinite(dropoffLat) ? dropoffLat : null,
    dropoffLng: Number.isFinite(dropoffLng) ? dropoffLng : null,
    otwTrueBenefitType: otwTrueBenefitType ?? null,
  };
  
  // Trigger Zapier Webhook for the Money Loop
  if (process.env.OTW_SYNTHETIC_STAGING !== 'true') await sendZapierWebhook('job_request_created', {
    schemaVersion: 1,
    requestId: created.id,
    submittedAt: new Date().toISOString(),
    businessType: 'otw',
    feature: 'job_requests',
    action: 'created',
    entityType: 'job_request',
    entityId: created.id,
    orderId: created.id,
    customerName: user.name || '',
    customerEmail: user.email || '',
    customerPhone,
    orderType: created.serviceType,
    serviceType: created.serviceType,
    pickupAddress: created.pickupAddress,
    dropoffAddress: created.dropoffAddress,
    notes,
    paymentPreference: paymentPreferenceInput,
    paymentPreferenceResolved: paymentPreference,
    milesInput: jobRequest.milesInput,
    milesComputed: jobRequest.milesComputed,
    milesEstimate: jobRequest.milesEstimate,
    pickupLat: jobRequest.pickupLat,
    pickupLng: jobRequest.pickupLng,
    dropoffLat: jobRequest.dropoffLat,
    dropoffLng: jobRequest.dropoffLng,
    otwTrueBenefitType: jobRequest.otwTrueBenefitType,
    job: {
      serviceType: created.serviceType,
      pickupAddress: created.pickupAddress,
      dropoffAddress: created.dropoffAddress,
    },
    jobRequest,
    totalEstimated: createdDeliveryFeeCents / 100,
    totalAmount: createdDeliveryFeeCents / 100,
    status: effectivePaymentRequired ? 'Awaiting Payment' : 'New',
    paymentRequired: effectivePaymentRequired,
    source: 'otw_webapp',
  });
  
  revalidatePath('/requests');
  revalidatePath('/dashboard');
  
  redirect(effectivePaymentRequired ? `/pay/${created.id}` : `/request/${created.id}`);
}

export async function getUserRequests() {
  const user = await getCurrentUser();
  if (!user) return [];

  const prisma = getPrisma();

  const orders = await prisma.deliveryRequest.findMany({
    where: { userId: user.id, status: { not: DeliveryRequestStatus.DRAFT } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      serviceType: true,
      pickupAddress: true,
      dropoffAddress: true,
      status: true,
      deliveryFeeCents: true,
      discountCents: true,
      tipCents: true,
      createdAt: true,
    },
  });

  const orderIds = orders.map((order) => order.id);
  const serviceMilesPaidByRequestId = new Map<string, number>();
  const milesSettlementRequestIds = new Set<string>();
  const stripePaidRequestIds = new Set<string>();

  if (orderIds.length > 0) {
    const deductedMiles = await prisma.serviceMilesLedger.groupBy({
      by: ['deliveryRequestId'],
      where: {
        deliveryRequestId: { in: orderIds },
        transactionType: ServiceMilesTransactionType.DEDUCT_REQUEST,
        amount: { lt: 0 },
      },
      _sum: {
        amount: true,
      },
    });

    for (const row of deductedMiles) {
      if (!row.deliveryRequestId) continue;
      const summed = typeof row._sum.amount === 'number' ? row._sum.amount : 0;
      if (summed < 0) {
        serviceMilesPaidByRequestId.set(row.deliveryRequestId, Math.abs(Math.trunc(summed)));
      }
    }

    const milesSettlements = await prisma.serviceMilesLedger.findMany({
      where: {
        deliveryRequestId: { in: orderIds },
        externalRef: {
          contains: 'MILES_SETTLE',
        },
      },
      select: {
        deliveryRequestId: true,
      },
    });

    for (const settlement of milesSettlements) {
      if (!settlement.deliveryRequestId) continue;
      milesSettlementRequestIds.add(settlement.deliveryRequestId);
    }

    const stripePayments = await prisma.paymentTransaction.findMany({
      where: {
        orderId: { in: orderIds },
        provider: 'STRIPE',
        status: 'SUCCEEDED',
      },
      select: {
        orderId: true,
      },
    });

    for (const payment of stripePayments) {
      if (!payment.orderId) continue;
      stripePaidRequestIds.add(payment.orderId);
    }
  }

  const computeOrderTotalCents = (order: (typeof orders)[number]) => {
    const deliveryFee = typeof order.deliveryFeeCents === 'number' ? order.deliveryFeeCents : 0;
    const discount = typeof order.discountCents === 'number' ? order.discountCents : 0;
    const tip = typeof order.tipCents === 'number' ? order.tipCents : 0;
    const total = Math.max(0, deliveryFee - discount + tip);
    return total > 0 ? total : null;
  };

  const mapped = orders.map((order) => ({
    id: order.id,
    kind: 'ORDER' as const,
    serviceType: order.serviceType,
    pickup: order.pickupAddress,
    dropoff: order.dropoffAddress,
    status: order.status === DeliveryRequestStatus.CANCELED ? 'CANCELLED' : order.status,
    costCents: computeOrderTotalCents(order),
    serviceMilesPaid: serviceMilesPaidByRequestId.get(order.id) ?? null,
    paidWithServiceMilesOnly:
      milesSettlementRequestIds.has(order.id) && !stripePaidRequestIds.has(order.id),
    createdAt: order.createdAt,
    href: `/requests/${order.id}`,
  })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return mapped;
}

export async function getRequest(id: string) {
  const user = await getCurrentUser();
  if (!user) return null;

  const prisma = getPrisma();
  const request = await prisma.deliveryRequest.findUnique({
    where: { id },
    omit: {
      pickupPassBase64: true,
    },
    include: {
      assignedDriver: {
        include: { user: true }
      },
      user: true,
      orderConfirmation: {
        select: {
          id: true,
          customerConfirmed: true,
          confirmedAt: true,
          disputeStatus: true,
          disputedItems: true,
        },
      },
    }
  });

  if (!request) return null;

  const role = user.role;
  const isCustomer = request.userId === user.id;
  const isAssignedDriver = request.assignedDriver?.userId === user.id;
  const isAdmin = role === 'ADMIN';

  if (!isCustomer && !isAssignedDriver && !isAdmin) {
    return null;
  }

  const purgedCount = await purgeExpiredPickupPassForRequest(prisma, request.id);
  if (purgedCount > 0) {
    request.pickupPassMimeType = null;
    request.pickupPassUploadedAt = null;
    request.pickupPassExpiresAt = null;
  }

  const deductedMiles = await prisma.serviceMilesLedger.aggregate({
    where: {
      deliveryRequestId: request.id,
      transactionType: ServiceMilesTransactionType.DEDUCT_REQUEST,
      amount: { lt: 0 },
    },
    _sum: {
      amount: true,
    },
  });

  const serviceMilesPaid =
    typeof deductedMiles._sum.amount === 'number' && deductedMiles._sum.amount < 0
      ? Math.abs(Math.trunc(deductedMiles._sum.amount))
      : null;

  const [milesSettlement, stripePayment] = await Promise.all([
    prisma.serviceMilesLedger.findFirst({
      where: {
        deliveryRequestId: request.id,
        externalRef: {
          contains: 'MILES_SETTLE',
        },
      },
      select: {
        id: true,
      },
    }),
    prisma.paymentTransaction.findFirst({
      where: {
        orderId: request.id,
        provider: 'STRIPE',
        status: 'SUCCEEDED',
      },
      select: {
        id: true,
      },
    }),
  ]);

  return {
    ...request,
    serviceMilesPaid,
    paidWithServiceMilesOnly: Boolean(milesSettlement) && !stripePayment,
  };
}
