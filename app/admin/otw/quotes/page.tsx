import Link from 'next/link';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { describeLead } from '@/lib/lead-notification';
import { formatCents } from '@/lib/service-quote';

export const dynamic = 'force-dynamic';

export default async function QuotesPage() {
  await requireRole(['ADMIN']);
  const db = getPrisma();
  const leads = await db.otwLead.findMany({ where: { interestType: { in: ['SERVICE_REQUEST', 'BUSINESS_ACCOUNT', 'MEMBERSHIP_INTEREST'] } }, orderBy: { createdAt: 'desc' }, take: 60 });
  const quotes = await db.serviceQuote.findMany({ where: { leadId: { in: leads.map(lead => lead.id) } }, orderBy: { revision: 'desc' }, select: { leadId: true, status: true, priceCents: true, paidAt: true } }).catch(() => []);
  return (
    <div className="space-y-6">
      <OtwSectionHeader title="Requests and quotes" subtitle="Open a request to check its cost and send a price." />
      <ul className="divide-y divide-border/70 rounded-2xl border border-border/70 bg-card">
        {leads.map(lead => {
          const quote = quotes.find(row => row.leadId === lead.id);
          const estimate = (lead.metadata as { websitePriceCents?: number } | null)?.websitePriceCents;
          return (
            <li key={lead.id}><Link href={'/admin/otw/quotes/' + lead.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-5 py-3.5 hover:bg-foreground/5">
              <span><span className="font-medium">{lead.name || lead.email || lead.phone || 'No name'}</span><br /><span className="text-sm text-muted-foreground">{describeLead(lead)}, {lead.createdAt.toISOString().slice(0, 10)}</span></span>
              <span className="text-right text-sm">{quote ? `${quote.status.toLowerCase()} ${formatCents(quote.priceCents)}${quote.paidAt ? ', paid' : ''}` : 'No quote'}<br />{typeof estimate === 'number' ? <span className="text-muted-foreground">Estimate {formatCents(estimate)}</span> : null}</span>
            </Link></li>
          );
        })}
        {leads.length ? null : <li className="p-5">No requests yet.</li>}
      </ul>
    </div>
  );
}
