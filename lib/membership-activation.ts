import { prismaTransactionErrorCode } from './prisma-transaction-error';
import { Prisma, ServiceMilesTransactionType, MembershipStatus } from '@prisma/client';
import { getPrisma } from '@/lib/db';
import { issueMembershipCredits } from './mayne-credits';
import { CREDIT_MODEL, getOtwConfig, type PlanKey } from './otw-config';
import { calculateMonthlyMilesRollover, UNLIMITED_SERVICE_MILES } from './membership-miles';

interface ActivationParams {
  userId: string;
  subscriptionId: string;
  stripeCustomerId: string;
  status: MembershipStatus;
  currentPeriodEnd: Date | undefined;
  priceId?: string;
  planRecord: {
    id: string;
    name: string;
    monthlyServiceMiles: number;
    rolloverCapMiles: number;
  };
  invoiceId: string;
  subscriptionMetadata?: Record<string, string> | null;
  amountPaidCents?: number;
}

export async function activateMembershipAtomically(params: ActivationParams) {
  const activate = () => getPrisma().$transaction(async (tx) => {
    // A checkout redirect can race the authoritative subscription webhook.
    const current = await tx.membershipSubscription.findUnique({ where: { userId: params.userId } });
    if (
      (current?.stripeCustomerId && current.stripeCustomerId !== params.stripeCustomerId) ||
      (current?.stripeSubId && current.stripeSubId !== params.subscriptionId) ||
      (current?.stripeSubId === params.subscriptionId && current.status === 'CANCELED')
    ) {
      return { status: 'DEFERRED', membership: current, milesAdded: 0 };
    }
    return activateMembershipInTransaction(tx, params);
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  });

  for (let attempt = 0; ; attempt++) {
    try {
      return await activate();
    } catch (error) {
      const code = prismaTransactionErrorCode(error);
      if (attempt === 4 || (code !== 'P2034' && code !== 'P2002')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * 2 ** attempt + Math.random() * 15));
    }
  }
}

export async function activateMembershipInTransaction(
  tx: Prisma.TransactionClient,
  params: ActivationParams,
) {
  if (!params.invoiceId) throw new Error('Missing membership invoice ID');
  const {
    userId,
    subscriptionId,
    stripeCustomerId,
    status,
    currentPeriodEnd,
    priceId,
    planRecord,
    invoiceId,
  } = params;

  // Concurrent writes must abort the entire serializable transaction.
  let wallet = await tx.serviceMilesWallet.findUnique({ where: { userId } });

  if (!wallet) {
    wallet = await tx.serviceMilesWallet.create({ data: { userId } });
  }

  const idempotencyKeyBase = `stripe_invoice:${invoiceId}`;
  const rollInKey = `${idempotencyKeyBase}:ROLL_IN`;

  // Idempotency Check: Have we already processed this invoice?
  // We check against externalRef which is globally unique
  const alreadyProcessed = await tx.serviceMilesLedger.findUnique({
    where: { externalRef: rollInKey },
    select: { walletId: true },
  });

  if (alreadyProcessed && alreadyProcessed.walletId !== wallet.id) {
    throw new Error('Invoice already belongs to a different wallet');
  }
  // A replay must not restore an older plan or reactivate a canceled subscription.
  const membership = await tx.membershipSubscription.upsert({
    where: { userId },
    update: alreadyProcessed
      ? {}
      : {
          status,
          currentPeriodEnd,
          stripeCustomerId,
          stripeSubId: subscriptionId,
          ...(priceId ? { stripePriceId: priceId } : {}),
          planId: planRecord.id,
        },
    create: {
      userId,
      status,
      currentPeriodEnd,
      stripeCustomerId,
      stripeSubId: subscriptionId,
      ...(priceId ? { stripePriceId: priceId } : {}),
      planId: planRecord.id,
    },
  });

  if (alreadyProcessed) {
    return { status: 'ALREADY_PROCESSED', membership };
  }

  // Only subscriptions sold as $3 credit carry this marker. Earlier memberships keep their mileage terms.
  const sold = params.subscriptionMetadata;
  if (sold?.creditModel === CREDIT_MODEL) {
    if (params.amountPaidCents === undefined) throw new Error('Missing membership payment amount');
    const key = planRecord.name.replace('OTW ', '').toUpperCase() as PlanKey;
    const { config } = await getOtwConfig(tx);
    const current = Object.hasOwn(config.plans, key) ? config.plans[key] : null;
    if (!current) throw new Error('Unknown credit membership');
    // A customer keeps the amount they signed up for unless they change plans.
    const promised = sold.planName === planRecord.name ? Number(sold.creditCents) : NaN;
    const valueCents = Number.isSafeInteger(promised) && promised > 0 ? promised : current.creditsCents;
    await tx.serviceMilesLedger.create({
      data: { walletId: wallet.id, amount: 0, transactionType: ServiceMilesTransactionType.ROLL_IN, idempotencyKey: rollInKey, externalRef: rollInKey, description: `${rollInKey} credit membership` },
    });
    await issueMembershipCredits(tx, { userId, invoiceId, valueCents, collectedCents: params.amountPaidCents, config });
    return { status: 'SUCCESS', membership, milesAdded: 0 };
  }

  const currentBalance = wallet.balanceMiles;
  const rolloverCap = planRecord.rolloverCapMiles;
  const monthlyGrant = planRecord.monthlyServiceMiles;

  const { rolloverBank, expiredMiles, newBalance } = calculateMonthlyMilesRollover({
    currentBalance,
    rolloverCap,
    monthlyGrant,
  });

  // C. Create Ledger Entries
  // 1. Roll In (Marker for idempotency & history)
  await tx.serviceMilesLedger.create({
    data: {
      walletId: wallet.id,
      amount: 0,
      transactionType: ServiceMilesTransactionType.ROLL_IN,
      idempotencyKey: rollInKey, // Keep for legacy/internal consistency if needed
      externalRef: rollInKey, // New unique constraint
      description: `${rollInKey} rolled=${rolloverBank}`,
    },
  });

  const isUnlimited = newBalance === UNLIMITED_SERVICE_MILES;

  // 2. Expire old miles (if any)
  if (!isUnlimited && expiredMiles > 0) {
    await tx.serviceMilesLedger.create({
      data: {
        walletId: wallet.id,
        amount: -expiredMiles,
        transactionType: ServiceMilesTransactionType.EXPIRE,
        idempotencyKey: `${idempotencyKeyBase}:EXPIRE`,
        externalRef: `${idempotencyKeyBase}:EXPIRE`,
        description: `${idempotencyKeyBase}:EXPIRE cap=${rolloverCap}`,
      },
    });
  }

  // 3. Add Monthly Grant
  if (!isUnlimited && monthlyGrant > 0) {
    await tx.serviceMilesLedger.create({
      data: {
        walletId: wallet.id,
        amount: monthlyGrant,
        transactionType: ServiceMilesTransactionType.ADD_MONTHLY,
        idempotencyKey: `${idempotencyKeyBase}:ADD_MONTHLY`,
        externalRef: `${idempotencyKeyBase}:ADD_MONTHLY`,
        description: `${idempotencyKeyBase}:ADD_MONTHLY plan=${planRecord.name}`,
      },
    });
  }

  // D. Update Wallet Balance
  await tx.serviceMilesWallet.update({
    where: { id: wallet.id },
    data: {
      balanceMiles: newBalance,
      rolloverBankMiles: rolloverBank === UNLIMITED_SERVICE_MILES ? 0 : rolloverBank,
    },
  });

  return { status: 'SUCCESS', membership, milesAdded: monthlyGrant };
}
