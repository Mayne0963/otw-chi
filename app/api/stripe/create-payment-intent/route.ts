import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/roles";
import { z } from "zod";
import { getStripe } from "@/lib/stripe";
import { getPrisma } from "@/lib/db";
import { isAdminFreeCoupon } from "@/lib/admin-discount";
import { OTW_ORDERABLE_SERVICE_TYPES } from "@/lib/allowed-service-types";
import Stripe from "stripe";

export const runtime = "nodejs";

const intentSchema = z.object({
  amountCents: z.number().int().nonnegative(),
  couponCode: z.string().optional(),
  tipCents: z.number().int().nonnegative().optional(),
});

async function ensureBasicMembership(prisma: ReturnType<typeof getPrisma>, userId: string) {
  const existing = await prisma.membershipSubscription.findUnique({
    where: { userId },
  });
  if (existing) return existing;

  const plan =
    (await prisma.membershipPlan.findUnique({ where: { name: "OTW BASIC" } })) ??
    (await prisma.membershipPlan.create({
      data: {
        name: "OTW BASIC",
        description: "Best for food, groceries, and quick errands.",
        monthlyServiceMiles: 60,
        rolloverCapMiles: 0,
        advanceDiscountMax: 0,
        priorityLevel: 0,
        markupFree: false,
        cashAllowed: false,
        peerToPeerAllowed: false,
        allowedServiceTypes: [...OTW_ORDERABLE_SERVICE_TYPES],
        overageBillingMode: "INSTANT",
        overageRateCentsPerMile: 200,
        overageMinimumCents: 500,
        overageCreditLimitCents: 0,
      },
    }));

  return prisma.membershipSubscription.create({
    data: {
      userId,
      planId: plan.id,
    },
  });
}

export async function POST(req: Request) {
  if (process.env.OTW_DELIVERY_OPERATIONS_ACTIVE !== 'true') {
    return NextResponse.json({ error: 'Service activation pending. No payment or operational booking is available.' }, { status: 503 });
  }
  try {
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = intentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const prisma = getPrisma();
    
    const { amountCents, couponCode, tipCents = 0 } = parsed.data;
    const isAdmin = user.role === "ADMIN";

    if (couponCode && !isAdmin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (couponCode && isAdminFreeCoupon(couponCode)) {
      return NextResponse.json({
        free: true,
        clientSecret: null,
        message: "Admin discount applied",
      });
    }

    // Handle free orders (100% discount) or amounts too small for Stripe
    if (amountCents < 50) {
      return NextResponse.json({
        free: true,
        clientSecret: null,
        message: "Order is free or below minimum payment amount",
      });
    }

    const stripe = getStripe();

    // Ensure the user has a membership row (older DBs have `planId` NOT NULL)
    const membership = await ensureBasicMembership(prisma, user.id);

    // Get or create Stripe customer
    let stripeCustomerId = membership.stripeCustomerId;

    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: {
          userId: user.id,
          neonAuthId: user.neonAuthId,
        },
      });
      stripeCustomerId = customer.id;

      // Update user with Stripe customer ID
      await prisma.membershipSubscription.update({
        where: { userId: user.id },
        data: { stripeCustomerId },
      });
    }

    // Create Payment Intent
    const paymentIntentParams: Stripe.PaymentIntentCreateParams = {
      amount: amountCents,
      currency: "usd",
      customer: stripeCustomerId,
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        userId: user.id,
        neonAuthId: user.neonAuthId,
        orderType: "delivery",
        couponCode: couponCode || "",
        tipCents: String(tipCents),
      },
    };

    const paymentIntent = await stripe.paymentIntents.create(paymentIntentParams);
    if (!paymentIntent.client_secret) {
      return NextResponse.json(
        { error: "Stripe did not return a client secret" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      free: false,
    });
  } catch (error) {
    console.error("[CREATE_PAYMENT_INTENT_ERROR]", error);
    const message = error instanceof Error ? error.message : "Failed to create payment intent";
    return NextResponse.json(
      { error: process.env.NODE_ENV === "production" ? "Failed to create payment intent" : message },
      { status: 500 }
    );
  }
}
