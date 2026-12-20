import type { PrismaClient } from '@prisma/client';

const windowDays = 30;
const dayMilliseconds = 86_400_000;

export async function readCommandFinancialEvidence(db: PrismaClient, asOf: Date) {
  const startsAt = new Date(asOf.getTime() - windowDays * dayMilliseconds);
  const [maintenance, receipts, refunds] = await Promise.all([
    db.fleetMaintenanceWindow.groupBy({
      by: ['vehicleId'],
      where: { outcome: 'COMPLETED', closedAt: { gte: startsAt, lt: asOf } },
      _sum: { actualCostCents: true },
      _count: { _all: true, actualCostCents: true },
    }),
    db.$queryRaw<Array<{ live: bigint; test: bigint; unclassified: bigint; unclassifiedCount: bigint }>>`
      SELECT
        COALESCE(SUM("amountCents") FILTER (WHERE metadata->'livemode' = 'true'::jsonb), 0)::bigint AS live,
        COALESCE(SUM("amountCents") FILTER (WHERE metadata->'livemode' = 'false'::jsonb), 0)::bigint AS test,
        COALESCE(SUM("amountCents") FILTER (WHERE (metadata->'livemode' IN ('true'::jsonb, 'false'::jsonb)) IS NOT TRUE), 0)::bigint AS unclassified,
        COUNT(*) FILTER (WHERE (metadata->'livemode' IN ('true'::jsonb, 'false'::jsonb)) IS NOT TRUE) AS "unclassifiedCount"
      FROM "PaymentTransaction"
      WHERE provider = 'STRIPE' AND status = 'SUCCEEDED' AND currency = 'usd'
        AND "stripeReference" IS NOT NULL AND "amountCents" >= 0
        AND "createdAt" >= ${startsAt} AND "createdAt" < ${asOf}
    `,
    db.stripeRefund.groupBy({
      by: ['livemode'],
      where: {
        stripeAccountId: 'platform',
        currency: 'usd',
        status: 'succeeded',
        stripeCreatedAt: { gte: startsAt, lt: asOf },
      },
      _sum: { amountMinor: true },
      _count: { _all: true },
    }),
  ]);
  const vehicles = await db.fleetVehicle.findMany({
    where: { id: { in: maintenance.map(({ vehicleId }) => vehicleId) } },
    select: { id: true, code: true, label: true },
  });
  const byVehicleId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const byVehicle = maintenance.map((row) => {
    const vehicle = byVehicleId.get(row.vehicleId);
    return {
      vehicleId: row.vehicleId,
      code: vehicle?.code ?? row.vehicleId,
      label: vehicle?.label ?? '',
      completed: row._count._all,
      missingCost: row._count._all - row._count.actualCostCents,
      costCents: row._sum.actualCostCents ?? 0,
    };
  }).sort((a, b) => b.costCents - a.costCents || a.code.localeCompare(b.code));
  const [receipt] = receipts;
  const liveRefund = refunds.find((refund) => refund.livemode);
  const testRefund = refunds.find((refund) => !refund.livemode);
  const liveRefundCents = liveRefund?._sum.amountMinor ?? 0;
  const liveReceiptsLessRefundsCents = Number(receipt.live) - liveRefundCents;
  return {
    windowDays,
    startsAt: startsAt.toISOString(),
    endsAt: asOf.toISOString(),
    grossLiveReceiptCents: Number(receipt.live),
    testReceiptCents: Number(receipt.test),
    liveRefundCents,
    liveRefundCount: liveRefund?._count._all ?? 0,
    testRefundCents: testRefund?._sum.amountMinor ?? 0,
    liveReceiptsLessRefundsCents,
    unclassifiedReceiptCents: Number(receipt.unclassified),
    unclassifiedReceiptCount: Number(receipt.unclassifiedCount),
    maintenance: {
      costCents: byVehicle.reduce((sum, vehicle) => sum + vehicle.costCents, 0),
      completed: byVehicle.reduce((sum, vehicle) => sum + vehicle.completed, 0),
      missingCost: byVehicle.reduce((sum, vehicle) => sum + vehicle.missingCost, 0),
      byVehicle,
    },
  };
}

export type CommandFinancialEvidence = Awaited<ReturnType<typeof readCommandFinancialEvidence>>;
