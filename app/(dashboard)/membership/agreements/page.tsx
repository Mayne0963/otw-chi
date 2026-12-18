import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import { businessAgreementsActive, businessAgreementTestMode } from '@/lib/business-membership-agreement';
import { acceptBusinessAgreementAction } from '@/app/actions/business-membership-agreement';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';
import BusinessAgreementTerms from '@/components/membership/BusinessAgreementTerms';

const messages = {
  accepted: 'Agreement acceptance recorded.',
  stale: 'This offer changed, expired or was withdrawn. Review the latest version.',
  unavailable: 'This agreement is unavailable.',
  disabled: 'Agreement acceptance is temporarily disabled.',
  invalid: 'Enter your name and confirm your authority to accept.',
} as const;

export default async function BusinessAgreementsPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  const { result } = await searchParams;
  const testMode = businessAgreementTestMode();
  const requests = await getPrisma().businessMembershipInvoiceRequest.findMany({
    where: { userId: user.id, agreements: { some: { ownerUserId: user.id, testMode } } },
    select: {
      id: true,
      agreements: {
        where: { ownerUserId: user.id, testMode },
        orderBy: { version: 'desc' },
        take: 1,
      },
    },
    orderBy: { createdAt: 'desc' },
  }).catch((error: unknown) => {
    if (prismaTransactionErrorCode(error) === 'P2021') return null;
    throw error;
  });
  const acceptedIds = requests?.flatMap(({ agreements }) => agreements[0]?.acceptedAt ? [agreements[0].id] : []) ?? [];
  const deliveries = acceptedIds.length ? await getPrisma().businessMembershipInvoiceDelivery.findMany({
    where: { agreementId: { in: acceptedIds }, livemode: !testMode, releasedAt: { not: null } },
    select: { agreementId: true },
  }).catch((error: unknown) => {
    if (prismaTransactionErrorCode(error) === 'P2021') return [];
    throw error;
  }) : [];
  const delivered = new Set(deliveries.map(({ agreementId }) => agreementId));
  const message = result && Object.hasOwn(messages, result) ? messages[result as keyof typeof messages] : null;
  const now = new Date();
  return (
    <OtwPageShell>
      <Link href="/membership" className="text-sm underline">Membership</Link>
      <OtwSectionHeader title="Business agreements" />
      {message && <p role="status" className="mb-3 text-sm">{message}</p>}
      {!requests && <p>Agreement records are temporarily unavailable.</p>}
      {requests?.length === 0 && <p>No business agreements have been published for this account.</p>}
      {requests?.map(({ id, agreements: [agreement] }) => (
        <OtwCard key={id} className="mb-4 space-y-4 p-4">
          <h2 className="text-lg font-semibold">{agreement.businessLegalName}</h2>
          <p>{agreement.planName}</p>
          <BusinessAgreementTerms agreement={agreement} />
          {delivered.has(agreement.id) && (
            <a href={`/api/membership/business-invoices/${encodeURIComponent(id)}`} rel="noreferrer" className="inline-block underline">
              Open {testMode ? 'test ' : ''}invoice in Stripe
            </a>
          )}
          {businessAgreementsActive() && !agreement.acceptedAt && !agreement.withdrawnAt && agreement.expiresAt > now && (
            <form action={acceptBusinessAgreementAction.bind(null, id)} className="space-y-3">
              <input type="hidden" name="version" value={agreement.version} />
              <input type="hidden" name="digest" value={agreement.digest} />
              <label className="block">Full name <input name="signerName" autoComplete="name" required maxLength={120} className="ml-2 rounded bg-black/40 p-2" /></label>
              <label className="flex items-start gap-2">
                <input type="checkbox" name="consent" required className="mt-1" />
                <span>I have reviewed this version and am authorized to accept these terms for {agreement.businessLegalName}.</span>
              </label>
              <OtwButton type="submit" variant="gold">{testMode ? 'Accept test agreement' : 'Accept agreement'}</OtwButton>
            </form>
          )}
        </OtwCard>
      ))}
    </OtwPageShell>
  );
}
