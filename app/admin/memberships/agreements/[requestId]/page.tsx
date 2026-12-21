import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { businessAgreementsActive, businessAgreementTestMode } from '@/lib/business-membership-agreement';
import { businessStripeDraftAmount } from '@/lib/business-membership-invoice-draft';
import { publishBusinessAgreementAction, withdrawBusinessAgreementAction } from '@/app/actions/business-membership-agreement';
import { releaseBusinessMembershipInvoiceAction } from '@/app/actions/business-membership-invoice-delivery';
import { businessInvoiceDeliveryActive } from '@/lib/business-membership-invoice-delivery';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';
import BusinessInvoicePaymentSummary from '@/components/membership/BusinessInvoicePaymentSummary';
import BusinessAgreementTerms from '@/components/membership/BusinessAgreementTerms';

const messages = {
  published: 'The agreement version is available to the account owner.',
  withdrawn: 'The agreement was withdrawn.',
  accepted: 'The accepted agreement is locked.',
  stale: 'The agreement changed. Review the current version.',
  disabled: 'Agreement publishing is disabled.',
  unavailable: 'An account-owned request with a prepared billing workflow is required.',
  invalid: 'Check the approved terms, expiry, price and service limit.',
  'invoice-released': 'Invoice release recorded for the account owner’s membership portal.',
  'invoice-disabled': 'Invoice release is disabled.',
  'invoice-unavailable': 'A matching Stripe draft and accepted agreement are required.',
  'invoice-review': 'Check the Stripe invoice. A pending release can be reconciled from this page.',
} as const;

export default async function AdminBusinessAgreementPage({ params, searchParams }: {
  params: Promise<{ requestId: string }>;
  searchParams: Promise<{ result?: string }>;
}) {
  await requireRole(['ADMIN']);
  const { requestId } = await params;
  const { result } = await searchParams;
  const prisma = getPrisma();
  const request = await prisma.businessMembershipInvoiceRequest.findUnique({
    where: { id: requestId },
    select: { businessLegalName: true, sourceLeadId: true, planName: true, status: true, invoiceWorkflowType: true, userId: true, stripeInvoiceId: true },
  });
  if (!request) notFound();
  const agreements = await prisma.businessMembershipAgreement.findMany({
    where: { invoiceRequestId: requestId, testMode: businessAgreementTestMode() },
    orderBy: { version: 'desc' },
    take: 20,
  }).catch((error: unknown) => {
    if (prismaTransactionErrorCode(error) === 'P2021') return null;
    throw error;
  });
  const current = agreements?.[0];
  const canPublish = agreements !== null && businessAgreementsActive() && request.userId &&
    request.status === 'CONVERTED' && (request.invoiceWorkflowType === 'MANUAL' ||
    (request.invoiceWorkflowType === 'STRIPE_DRAFT_READY' && request.stripeInvoiceId)) && !current?.acceptedAt;
  const delivery = current?.acceptedAt && request.invoiceWorkflowType === 'STRIPE_DRAFT_READY'
    ? await prisma.businessMembershipInvoiceDelivery.findUnique({
      where: { invoiceRequestId: requestId }, select: { releasedAt: true, agreementId: true, providerPaidCents: true, reconciledAt: true },
    }).catch((error: unknown) => {
      if (prismaTransactionErrorCode(error) === 'P2021') return undefined;
      throw error;
    })
    : undefined;
  const verified = delivery?.releasedAt ? await prisma.paymentTransaction.aggregate({
    where: { businessInvoiceRequestId: requestId, status: 'SUCCEEDED' }, _sum: { amountCents: true },
  }) : null;
  const canReleaseInvoice = businessInvoiceDeliveryActive() && delivery !== undefined &&
    !delivery?.releasedAt && Boolean(current?.acceptedAt) && Boolean(request.stripeInvoiceId);
  const fixedAmount = businessStripeDraftAmount(request.planName);
  const message = result && Object.hasOwn(messages, result) ? messages[result as keyof typeof messages] : null;

  return (
    <OtwPageShell>
      <Link href="/admin/memberships" className="text-sm underline">Membership administration</Link>
      <OtwSectionHeader title={request.businessLegalName} subtitle={request.planName} />
      {request.sourceLeadId && <p className="mb-3 text-sm">Source proposal {request.sourceLeadId}. Review the requested service scope separately from membership terms.</p>}
      {message && <p role="status" className="mb-3 text-sm">{message}</p>}
      {!agreements && <p>Agreement records are temporarily unavailable.</p>}
      {current && (
        <OtwCard className="mb-4 space-y-3 p-4">
          <h2 className="font-semibold">Current agreement</h2>
          <BusinessAgreementTerms agreement={current} />
          {delivery?.releasedAt && delivery.agreementId === current.id && (
            <>
              <p>Invoice release recorded in membership portal.</p>
              <BusinessInvoicePaymentSummary providerPaidCents={delivery.providerPaidCents}
                verifiedCents={verified?._sum.amountCents ?? 0} reconciledAt={delivery.reconciledAt} />
            </>
          )}
          {canReleaseInvoice && (
            <form action={releaseBusinessMembershipInvoiceAction.bind(null, requestId, Boolean(delivery))}>
              <OtwButton type="submit" variant="gold">
                {delivery ? 'Resume invoice release' : 'Release invoice to account'}
              </OtwButton>
            </form>
          )}
          {!current.acceptedAt && !current.withdrawnAt && (
            <form action={withdrawBusinessAgreementAction.bind(null, requestId, current.digest)}>
              <OtwButton type="submit" variant="outline">Withdraw agreement</OtwButton>
            </form>
          )}
        </OtwCard>
      )}
      {canPublish && (
        <OtwCard className="mb-4 p-4">
          <form action={publishBusinessAgreementAction.bind(null, requestId)} className="space-y-4">
            <label className="block">
              <span>Approved agreement terms</span>
              <textarea name="terms" required maxLength={20000} className="mt-1 block min-h-48 w-full rounded border border-white/20 bg-black/30 p-2" />
            </label>
            <label className="block">
              <span>Term in months</span>
              <input type="number" name="termMonths" min="1" max="2147483647" required className="ml-2 rounded bg-black/40 p-2" />
            </label>
            <label className="block">
              <span>Offer expiration date (UTC)</span>
              <input type="date" name="expiresOn" required className="ml-2 rounded bg-black/40 p-2" />
            </label>
            {!fixedAmount && (
              <fieldset className="space-y-3">
                <legend>Custom pricing and capacity</legend>
                <label className="block">Monthly amount (USD) <input name="monthlyAmount" inputMode="decimal" required className="rounded bg-black/40 p-2" /></label>
                <label className="block">Maximum monthly units <input name="monthlyLimit" type="number" min="1" required className="rounded bg-black/40 p-2" /></label>
                <label className="block">Service unit <input name="serviceUnit" maxLength={80} required className="rounded bg-black/40 p-2" /></label>
              </fieldset>
            )}
            <OtwButton type="submit" variant="gold">{current ? 'Publish new version' : 'Publish agreement'}</OtwButton>
          </form>
        </OtwCard>
      )}
      {agreements && agreements.length > 1 && (
        <OtwCard className="space-y-3 p-4">
          <h2 className="font-semibold">Previous versions</h2>
          {agreements.slice(1).map((agreement) => (
            <details key={agreement.id}>
              <summary>Version {agreement.version} · {agreement.digest.slice(0, 12)}</summary>
              <BusinessAgreementTerms agreement={agreement} />
            </details>
          ))}
        </OtwCard>
      )}
    </OtwPageShell>
  );
}
