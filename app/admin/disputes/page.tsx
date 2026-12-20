import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';
import { cardRefundSubmissionActive } from '@/lib/refunds/delivery-card-refund';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth/roles';
import DisputeResolutionTable from '@/components/admin/DisputeResolutionTable';
import { getSignedUrlForObjectRef } from '@/lib/storage';

const statusOptions = ['OPEN', 'NEEDS_INFO', 'RESOLVED_APPROVED', 'RESOLVED_DENIED'] as const;

export const dynamic = 'force-dynamic';

export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string }>;
}) {
  await requireRole(['ADMIN']);
  const resolvedSearchParams = await searchParams;
  const selectedStatusParam = resolvedSearchParams?.status?.toUpperCase();
  const selectedStatus = statusOptions.find((status) => status === selectedStatusParam);
  const prisma = getPrisma();

  const disputes = await prisma.orderConfirmation.findMany({
    where: {
      disputeStatus: selectedStatus ? selectedStatus : { in: [...statusOptions] },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      id: true,
      deliveryRequestId: true,
      createdAt: true,
      updatedAt: true,
      totalSnapshot: true,
      customerConfirmed: true,
      confirmedAt: true,
      disputeStatus: true,
      disputeNotes: true,
      evidenceUrls: true,
      disputedItems: true,
      resolutionNotes: true,
      refundAmount: true,
      deliveryRequest: {
        select: {
          isLocked: true,
          status: true,
        },
      },
    },
  });

  const approvedIds = disputes.filter((dispute) => dispute.disputeStatus === 'RESOLVED_APPROVED').map(({ id }) => id);
  const submissions = approvedIds.length
    ? await prisma.deliveryRefundSubmission.findMany({
      where: { confirmationId: { in: approvedIds } },
      select: { confirmationId: true, stripeRefundId: true },
    }).catch((error: unknown) => {
      if (prismaTransactionErrorCode(error) === 'P2021') return null;
      throw error;
    })
    : [];
  const submissionById = new Map(submissions?.map((record) => [record.confirmationId, record]));
  const refundSubmissionEnabled = submissions !== null && cardRefundSubmissionActive();

  const rows = await Promise.all(
    disputes.map(async (dispute) => {
      const evidenceUrls = await Promise.all(
        dispute.evidenceUrls.map(async (value) => {
          if (!value.startsWith('s3://')) return value;
          return (await getSignedUrlForObjectRef(value, 900)) ?? value;
        })
      );

      return {
        id: dispute.id,
        deliveryRequestId: dispute.deliveryRequestId,
        createdAt: dispute.createdAt.toISOString(),
        updatedAt: dispute.updatedAt.toISOString(),
        orderTotal: dispute.totalSnapshot?.toFixed(2) ?? null,
        customerConfirmed: dispute.customerConfirmed,
        confirmedAt: dispute.confirmedAt?.toISOString() ?? null,
        disputeStatus: dispute.disputeStatus,
        disputeNotes: dispute.disputeNotes,
        evidenceUrls,
        requestLocked: dispute.deliveryRequest.isLocked,
        requestStatus: dispute.deliveryRequest.status,
        disputedItems: Array.isArray(dispute.disputedItems)
          ? (dispute.disputedItems as Array<{ itemKey?: string; name?: string; qtyDisputed?: number; reason?: string; details?: string }>)
          : [],
        resolutionNotes: dispute.resolutionNotes,
        refundAmount: dispute.refundAmount ? dispute.refundAmount.toFixed(2) : null,
        refundSubmission: submissionById.get(dispute.id) ?? null,
      };
    })
  );

  return (
    <OtwPageShell>
      <OtwSectionHeader
        title="Dispute Review"
        subtitle="Review customer disputes and resolve outcomes."
      />

      <OtwCard className="mt-4">
        <div className="flex flex-wrap gap-2">
          <OtwButton as="a" href="/admin/disputes" variant={!selectedStatus ? 'gold' : 'outline'} size="sm">
            All
          </OtwButton>
          {statusOptions.map((status) => (
            <OtwButton
              key={status}
              as="a"
              href={`/admin/disputes?status=${status}`}
              variant={selectedStatus === status ? 'gold' : 'outline'}
              size="sm"
            >
              {status}
            </OtwButton>
          ))}
        </div>
      </OtwCard>

      <OtwCard className="mt-4">
        <DisputeResolutionTable disputes={rows} refundSubmissionEnabled={refundSubmissionEnabled} />
      </OtwCard>
    </OtwPageShell>
  );
}
