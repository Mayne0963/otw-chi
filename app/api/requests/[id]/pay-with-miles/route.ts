import { resolveDeliveryFeeMilesRequired } from '@/lib/delivery-fee-settlement';
import { deliveryBookingAvailableFor, deliveryCollectionActive, deliveryPaymentUnavailable } from '@/lib/delivery-activation';
import { releaseCardAttempt } from '@/lib/release-card-attempt';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import { OverageBillingMode, OverageStatus, ServiceMilesTransactionType } from '@prisma/client';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { UNLIMITED_SERVICE_MILES } from '@/lib/membership-miles';
import { shouldRequireDeliveryFeePayment } from '@/lib/delivery-payment';

export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ id: string }> };

const selection = z
  .object({
    scope: z.enum(['DELIVERY_FEE', 'OVERAGE']),
    requiredMiles: z.number().int().positive(),
  })
  .strict();

export async function POST(req: Request, { params }: RouteParams) {
  const unavailable = deliveryPaymentUnavailable();
  if (unavailable) return unavailable;
  const parsed = selection.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid miles selection' }, { status: 400 });
  const { scope, requiredMiles: expectedMiles } = parsed.data;
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!deliveryBookingAvailableFor(user.email)) {
    return NextResponse.json({ error: 'Synthetic payment requires a test customer.' }, { status: 403 });
  }

  const { id } = await params;
  const prisma = getPrisma();

  try {
    const delivery = scope === 'DELIVERY_FEE';
    type CardAttempt = { sessionId: string | null; intentId: string | null };
    const settle = (released?: CardAttempt) =>
      prisma.$transaction(async (tx) => {
        // Serialize the request before reading its balances. A retry cannot move
        // from delivery to overage or decrement the wallet before finding its receipt.
        await tx.$queryRaw`SELECT id FROM "DeliveryRequest" WHERE id = ${id} FOR UPDATE`;
        const request = await tx.deliveryRequest.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            status: true,
            serviceType: true,
            otwTrueBenefitType: true,
            deliveryCheckoutSessionId: true,
            deliveryPaymentIntentId: true,
            overagePaymentIntentId: true,
            deliveryFeeCents: true,
            deliveryFeePaid: true,
            paymentRequired: true,
            serviceMilesFinal: true,
            overageBillingMode: true,
            overageStatus: true,
            overageMiles: true,
            user: {
              select: {
                membership: {
                  select: {
                    plan: {
                      select: {
                        overageRateCentsPerMile: true,
                      },
                    },
                  },
                },
              },
            },
          },
        });

        if (!request) {
          return { error: 'Request not found', status: 404 as const };
        }

        const isOwner = request.userId === user.id;
        const isAdmin = user.role === 'ADMIN';
        if (!isOwner && !isAdmin) {
          return { error: 'Forbidden', status: 403 as const };
        }

        if (request.status === 'CANCELED') return { error: 'Request canceled', status: 409 as const };
        if (delivery ? request.deliveryFeePaid : request.overageStatus === OverageStatus.PAID) {
          return { alreadyPaid: true as const };
        }
        if (!deliveryCollectionActive(request)) {
          return { error: 'Delivery payments are not active. No payment has been started.', status: 503 as const };
        }
        const requiresDeliveryFeePayment = shouldRequireDeliveryFeePayment({
          deliveryFeeCents: request.deliveryFeeCents,
          deliveryFeePaid: request.deliveryFeePaid,
          billingMode: request.overageBillingMode,
        });

        const requiresOveragePayment =
          request.paymentRequired &&
          request.overageBillingMode === OverageBillingMode.INSTANT &&
          request.overageStatus !== OverageStatus.PAID &&
          request.overageMiles > 0;

        if (delivery !== requiresDeliveryFeePayment || (!delivery && !requiresOveragePayment)) {
          return { error: 'Payment selection changed. Refresh your request.', status: 409 as const };
        }

        const dbUser = await tx.user.findUnique({
          where: { id: request.userId },
          select: {
            id: true,
            membership: {
              include: {
                plan: {
                  select: {
                    monthlyServiceMiles: true,
                  },
                },
              },
            },
            serviceMilesWallet: {
              select: {
                id: true,
                balanceMiles: true,
              },
            },
          },
        });

        if (!dbUser) {
          return { error: 'User not found', status: 404 as const };
        }

        const wallet =
          dbUser.serviceMilesWallet ??
          (await tx.serviceMilesWallet.create({
            data: { userId: dbUser.id },
            select: { id: true, balanceMiles: true },
          }));

        const unlimitedByWallet = wallet.balanceMiles === UNLIMITED_SERVICE_MILES;
        const unlimitedByPlan = dbUser.membership?.plan?.monthlyServiceMiles === UNLIMITED_SERVICE_MILES;
        const active =
          dbUser.membership &&
          ['ACTIVE', 'TRIALING'].includes(dbUser.membership.status) &&
          (!dbUser.membership.currentPeriodEnd || dbUser.membership.currentPeriodEnd > new Date());
        const hasUnlimited = active && (unlimitedByWallet || unlimitedByPlan);
        const deliveryFeeMilesRequired = resolveDeliveryFeeMilesRequired({
          serviceMilesFinal: request.serviceMilesFinal,
          deliveryFeeCents: request.deliveryFeeCents,
          overageRateCentsPerMile: request.user.membership?.plan?.overageRateCentsPerMile ?? null,
        });
        const overageMilesRequired = Math.max(0, request.overageMiles);
        const requiredMiles = requiresDeliveryFeePayment ? deliveryFeeMilesRequired : overageMilesRequired;

        if (requiredMiles <= 0 || requiredMiles !== expectedMiles) {
          return {
            error: 'Service Miles payment is unavailable for this request',
            status: 409 as const,
          };
        }

        if (!hasUnlimited && wallet.balanceMiles < requiredMiles) {
          return {
            error: 'Not enough Service Miles to settle this request',
            status: 409 as const,
            requiredMiles,
            availableMiles: wallet.balanceMiles,
          };
        }

        const sessionId = delivery ? request.deliveryCheckoutSessionId : null;
        const intentId = delivery ? request.deliveryPaymentIntentId : request.overagePaymentIntentId;
        if (released && (sessionId !== released.sessionId || intentId !== released.intentId)) {
          return { error: 'Payment method changed. Refresh your request.', status: 409 as const };
        }
        if (!released && (sessionId || intentId)) return { attempt: { sessionId, intentId } };

        if (!hasUnlimited && requiredMiles > 0) {
          const deduction = await tx.serviceMilesWallet.updateMany({
            where: {
              id: wallet.id,
              balanceMiles: {
                gte: requiredMiles,
              },
            },
            data: {
              balanceMiles: {
                decrement: requiredMiles,
              },
            },
          });

          if (deduction.count !== 1) {
            return {
              error: 'Service Miles balance changed. Please try again.',
              status: 409 as const,
            };
          }
        }

        const settlementScope = requiresDeliveryFeePayment ? 'DELIVERY_FEE' : 'OVERAGE';
        const externalRef = `request:${request.id}:${settlementScope}:MILES_SETTLE`;
        const idempotencyKey = externalRef;

        await tx.serviceMilesLedger.create({
          data: {
            walletId: wallet.id,
            amount: hasUnlimited ? 0 : -requiredMiles,
            transactionType: ServiceMilesTransactionType.DEDUCT_REQUEST,
            deliveryRequestId: request.id,
            idempotencyKey,
            externalRef,
            description: hasUnlimited
              ? `${requiresDeliveryFeePayment ? 'Delivery fee' : 'Overage'} settled for request ${request.id} on unlimited Service Miles plan`
              : `${requiresDeliveryFeePayment ? 'Delivery fee' : 'Overage'} settled using ${requiredMiles} Service Miles`,
          },
        });

        const nextPaymentRequired = requiresDeliveryFeePayment ? requiresOveragePayment : false;

        await tx.deliveryRequest.update({
          where: { id: request.id },
          data: {
            paymentRequired: nextPaymentRequired,
            ...(requiresDeliveryFeePayment
              ? {
                  deliveryFeePaid: true,
                }
              : {
                  overageStatus: OverageStatus.PAID,
                }),
          },
        });

        const refreshedWallet = await tx.serviceMilesWallet.findUnique({
          where: { id: wallet.id },
          select: { balanceMiles: true },
        });

        return {
          success: true as const,
          settledType: requiresDeliveryFeePayment ? ('DELIVERY_FEE' as const) : ('OVERAGE' as const),
          settledWithMiles: requiredMiles,
          remainingMiles: refreshedWallet?.balanceMiles ?? wallet.balanceMiles,
        };
      });

    let result = await settle();
    if (result.attempt) {
      // No database lock is held while contacting the payment provider.
      if (
        !(await releaseCardAttempt(
          id,
          result.attempt.sessionId,
          result.attempt.intentId,
          delivery ? 'delivery_fee' : 'overage_payment',
        ))
      ) {
        return NextResponse.json(
          { error: 'Card payment is processing. Refresh your request.' },
          { status: 409 },
        );
      }
      result = await settle(result.attempt);
    }

    if ('status' in result) {
      return NextResponse.json(
        {
          error: result.error,
          ...(typeof result.requiredMiles === 'number' ? { requiredMiles: result.requiredMiles } : {}),
          ...(typeof result.availableMiles === 'number' ? { availableMiles: result.availableMiles } : {}),
        },
        { status: result.status },
      );
    }

    if ('alreadyPaid' in result) {
      return NextResponse.json({ alreadyPaid: true });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('[REQUEST_PAY_WITH_MILES_ERROR]', {
      requestId: id,
      userId: user.id,
      error: error instanceof Error ? error.message : error,
    });
    return NextResponse.json({ error: 'Failed to settle request with Service Miles' }, { status: 500 });
  }
}
