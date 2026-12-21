import { createHash } from 'node:crypto';
import { z } from 'zod';
import { billingOrigin } from '@/lib/membership-checkout';
import { deliveryBookingAvailableFor, deliveryPaymentUnavailable } from '@/lib/delivery-activation';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { OverageBillingMode, OverageStatus } from '@prisma/client';
import { extractNeonAuthEmail, extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';
import { getStripe } from '@/lib/stripe';
import { getPrisma } from '@/lib/db';
import { ADMIN_FREE_COUPON_CODE, isAdminFreeCoupon } from '@/lib/admin-discount';
import { validatePromoCode, calculateDiscount, redeemPromoCode } from '@/lib/promo-code';
import { shouldRequireDeliveryFeePayment } from '@/lib/delivery-payment';

export const runtime = 'nodejs';

const checkoutInput = z
  .object({
    deliveryRequestId: z.string().trim().min(1),
    couponCode: z.string().trim().max(128).optional(),
  })
  .strict();

function hasOutstandingInstantOverage(request: {
  overageBillingMode: OverageBillingMode | null;
  overageStatus: OverageStatus;
  overageMiles: number;
  overageCents: number | null;
}): boolean {
  const overageCents = Number.isFinite(request.overageCents)
    ? Math.max(0, Math.round(Number(request.overageCents)))
    : 0;

  return (
    request.overageBillingMode === OverageBillingMode.INSTANT &&
    request.overageStatus !== OverageStatus.PAID &&
    request.overageMiles > 0 &&
    overageCents > 0
  );
}

export async function POST(req: Request) {
  const unavailable = deliveryPaymentUnavailable();
  if (unavailable) return unavailable;
  try {
    const neonSession = await getNeonSession();
    const userId = extractNeonAuthUserId(neonSession);
    const userEmail = extractNeonAuthEmail(neonSession);

    if (!userId || !userEmail) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const prisma = getPrisma();
    const dbUser = await prisma.user.findUnique({ where: { neonAuthId: userId } });
    if (!dbUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    if (!deliveryBookingAvailableFor(dbUser.email)) {
      return NextResponse.json({ error: 'Synthetic payment requires a test customer.' }, { status: 403 });
    }

    const parsed = checkoutInput.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const { deliveryRequestId, couponCode: requestedCouponCode } = parsed.data;
    const deliveryRequest = await prisma.deliveryRequest.findUnique({
      where: { id: deliveryRequestId },
      select: {
        id: true,
        userId: true,
        status: true,
        serviceType: true,
        otwTrueBenefitType: true,
        deliveryFeeCents: true,
        deliveryFeePaid: true,
        deliveryPaymentIntentId: true,
        deliveryCheckoutSessionId: true,
        overageBillingMode: true,
        overageStatus: true,
        overageMiles: true,
        overageCents: true,
      },
    });
    if (!deliveryRequest) return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    if (deliveryRequest.userId !== dbUser.id && dbUser.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const appUrl = billingOrigin();
    const requestUrl = appUrl + '/requests/' + encodeURIComponent(deliveryRequestId);
    if (deliveryRequest.deliveryFeePaid) {
      return NextResponse.json({ alreadyPaid: true, url: requestUrl });
    }
    const inactiveProgram = deliveryPaymentUnavailable(deliveryRequest);
    if (inactiveProgram) return inactiveProgram;

    const baseTotal = deliveryRequest.deliveryFeeCents;
    if (
      deliveryRequest.status === 'CANCELED' ||
      !baseTotal ||
      !shouldRequireDeliveryFeePayment({
        deliveryFeeCents: baseTotal,
        deliveryFeePaid: false,
        billingMode: deliveryRequest.overageBillingMode,
      })
    ) {
      return NextResponse.json({ error: 'No delivery fee is payable' }, { status: 409 });
    }
    if (deliveryRequest.deliveryPaymentIntentId) {
      return NextResponse.json({ error: 'A card payment is already in progress.' }, { status: 409 });
    }
    const stripe = getStripe();
    let discountCents = 0;
    let resolvedCouponCode: string | undefined;
    let stripeDiscounts: Array<{ promotion_code: string }> | undefined;
    let couponSource: 'internal' | 'stripe' | '' = '';
    let promoCodeId: string | undefined;

    if (requestedCouponCode) {
      // 1. Check Legacy Admin Coupon
      if (isAdminFreeCoupon(requestedCouponCode)) {
        if (dbUser.role !== 'ADMIN') {
          return NextResponse.json({ error: 'Forbidden: Admin coupon used by non-admin' }, { status: 403 });
        }
        discountCents = baseTotal; // 100% off total
        resolvedCouponCode = ADMIN_FREE_COUPON_CODE;
        couponSource = 'internal';
      } else {
        // 2. Check Database Promo Code
        const validation = await validatePromoCode(requestedCouponCode, dbUser.id, prisma);
        if (validation.valid) {
          discountCents = calculateDiscount(baseTotal, validation.promoCode);
          resolvedCouponCode = validation.promoCode.code;
          promoCodeId = validation.promoCode.id;
          couponSource = 'internal';
        } else {
          // 3. Fallback to Stripe Promotion Codes so dashboard coupon entry
          // can accept Stripe-native codes consistently.
          const stripePromotionCodes = await stripe.promotionCodes.list({
            code: requestedCouponCode,
            active: true,
            limit: 5,
          });

          const matchedPromotionCode = stripePromotionCodes.data.find(
            (promotionCode) => promotionCode.code.toUpperCase() === requestedCouponCode.toUpperCase(),
          );

          if (!matchedPromotionCode) {
            return NextResponse.json({ error: validation.error }, { status: 400 });
          }

          resolvedCouponCode = matchedPromotionCode.code;
          stripeDiscounts = [{ promotion_code: matchedPromotionCode.id }];
          couponSource = 'stripe';
        }
      }
    }

    if (discountCents < 0 || discountCents > baseTotal) {
      return NextResponse.json({ error: 'Invalid discount' }, { status: 409 });
    }
    const finalTotal = baseTotal - discountCents;
    if (finalTotal > 0 && finalTotal < 50) {
      return NextResponse.json({ error: 'Total must be at least $0.50' }, { status: 400 });
    }

    const previous = deliveryRequest.deliveryCheckoutSessionId;
    if (previous) {
      const current = await stripe.checkout.sessions.retrieve(previous);
      if (current.status === 'complete') {
        return NextResponse.json({
          url: requestUrl + '?checkout=success&session_id=' + encodeURIComponent(previous),
        });
      }
      if (current.status === 'open') {
        if (
          current.metadata?.userId !== dbUser.id ||
          current.metadata.deliveryRequestId !== deliveryRequestId
        ) {
          return NextResponse.json({ error: 'Another checkout is in progress.' }, { status: 409 });
        }
        if (
          current.url &&
          current.metadata.deliveryFeeCents === String(baseTotal) &&
          current.metadata.couponCode === (resolvedCouponCode ?? '') &&
          current.metadata.discountCents === String(discountCents)
        ) {
          return NextResponse.json({ url: current.url });
        }
        const expired = await stripe.checkout.sessions.expire(previous);
        if (expired.status !== 'expired') throw new Error('Checkout still active');
      } else if (current.status !== 'expired') throw new Error('Unknown checkout status');
    }

    const payable = {
      id: deliveryRequestId,
      userId: deliveryRequest.userId,
      deliveryFeeCents: baseTotal,
      deliveryFeePaid: false,
      deliveryPaymentIntentId: null,
      status: deliveryRequest.status,
      overageBillingMode: deliveryRequest.overageBillingMode,
    };
    if (finalTotal === 0) {
      const settled = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.deliveryRequest.updateMany({
            where: {
              ...payable,
              deliveryCheckoutSessionId: previous,
              overageStatus: deliveryRequest.overageStatus,
            },
            data: {
              deliveryFeePaid: true,
              deliveryCheckoutSessionId: null,
              paymentRequired: hasOutstandingInstantOverage(deliveryRequest),
              couponCode: resolvedCouponCode,
              discountCents,
            },
          });
          if (!updated.count) return false;
          if (promoCodeId) await redeemPromoCode(promoCodeId, dbUser.id, deliveryRequestId, tx);
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      if (!settled)
        return NextResponse.json({ error: 'Payment changed. Refresh the request.' }, { status: 409 });
      return NextResponse.json({
        url: requestUrl + '?checkout=success&free=true',
        free: true,
        couponCode: resolvedCouponCode,
        discountCents,
      });
    }

    const metadata = {
      neonAuthUserId: userId,
      userId: dbUser.id,
      purpose: 'order_payment',
      deliveryRequestId,
      deliveryFeeCents: String(baseTotal),
      subtotalCents: '0',
      tipCents: '0',
      couponCode: resolvedCouponCode ?? '',
      discountCents: String(discountCents),
      couponSource,
      promoCodeId: promoCodeId ?? '',
    };
    const params: Stripe.Checkout.SessionCreateParams = {
      mode: 'payment',
      customer_email: process.env.OTW_SYNTHETIC_STAGING === 'true' ? dbUser.email : userEmail,
      customer_creation: 'always',
      ...(!resolvedCouponCode ? { allow_promotion_codes: true } : {}),
      ...(stripeDiscounts ? { discounts: stripeDiscounts } : {}),
      client_reference_id: deliveryRequestId,
      metadata,
      payment_intent_data: { setup_future_usage: 'off_session', metadata },
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: { name: process.env.OTW_SYNTHETIC_STAGING === 'true' ? 'OTW Test Delivery Fee' : 'OTW Delivery Fee' },
            unit_amount: finalTotal,
          },
          quantity: 1,
        },
      ],
      success_url: requestUrl + '?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: appUrl + '/pay/' + encodeURIComponent(deliveryRequestId) + '?checkout=cancel',
    };
    const key = createHash('sha256')
      .update(JSON.stringify([previous, params]))
      .digest('hex');
    const session = await stripe.checkout.sessions.create(params, {
      idempotencyKey: 'delivery_checkout:' + key,
    });
    if (!session.url) throw new Error('Missing checkout URL');
    // Only disclose a checkout after it wins the race against other settlement methods.
    const bound = await prisma.deliveryRequest.updateMany({
      where: {
        ...payable,
        OR: [{ deliveryCheckoutSessionId: previous }, { deliveryCheckoutSessionId: session.id }],
      },
      data: { deliveryCheckoutSessionId: session.id },
    });
    if (!bound.count)
      return NextResponse.json({ error: 'Payment changed. Refresh the request.' }, { status: 409 });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) {
      return NextResponse.json({ error: 'Payment changed. Refresh the request.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Unable to start checkout. Please retry.' }, { status: 502 });
  }
}
