import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPreliminaryProposals } from '@/lib/preliminary-proposals';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';

export const dynamic = 'force-dynamic';

export default async function PreliminaryProposalsPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/dashboard/proposals');
  const proposals = await getPreliminaryProposals(user.id);
  return <OtwPageShell>
    <OtwSectionHeader title="Your preliminary proposals" subtitle="Automatically prepared from your recurring business service requests." />
    <p className="mt-3 text-sm text-white/70">These estimates await route, pricing and availability review. No service, subscription or payment is confirmed.</p>
    <div className="mt-5 space-y-4">
      {proposals.length === 0 && <OtwCard className="p-5"><p>No preliminary proposals yet.</p><Link className="mt-3 inline-block underline" href="/order">Request recurring business services</Link></OtwCard>}
      {proposals.map(proposal => <OtwCard key={proposal.id} className="p-5">
        <h2 className="text-lg font-semibold">{proposal.subject}</h2>
        <p className="mt-1 text-xs text-white/60">Reference {proposal.id} · Prepared {new Date(proposal.preparedAt).toLocaleDateString('en-US', { timeZone: 'UTC' })} UTC</p>
        <p className="mt-3 text-sm">{proposal.request.pickup} → {proposal.request.dropoff}</p>
        <p className="text-xs text-white/60">Requested frequency {proposal.request.frequency.replaceAll('_', ' ').toLowerCase()}{proposal.request.scheduledFor ? ` · Requested start ${new Date(proposal.request.scheduledFor).toLocaleString('en-US', { timeZone: 'UTC' })} UTC` : ''}</p>
        <p className="mt-3 whitespace-pre-wrap text-sm">{proposal.text}</p>
        <p className="mt-4 text-xs text-white/60">An OTW team member must review this request before providing a service agreement or invoice.</p>
        {proposal.invoiceReview ? <div className="mt-3 text-sm">
          <p>Membership review request {proposal.invoiceReview.id} · {proposal.invoiceReview.planName} · {proposal.invoiceReview.status.toLowerCase()}</p>
          <Link className="mt-2 inline-block underline" href="/membership/agreements">View reviewed agreements</Link>
          <p className="mt-2 text-xs text-white/60">Contact OTW to amend this request. Review status does not confirm service or payment.</p>
        </div> : <Link className="mt-3 inline-block text-sm underline" href={`/pricing?proposal=${encodeURIComponent(proposal.id)}#business-memberships`}>Review business membership options</Link>}
      </OtwCard>)}
    </div>
    <p className="mt-4 text-xs text-white/60">Showing proposals from your latest 50 business requests. Preparation does not enroll you in marketing email.</p>
    <Link className="mt-4 inline-block underline" href="/dashboard">Back to dashboard</Link>
  </OtwPageShell>;
}
