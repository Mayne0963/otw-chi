import { redirect } from 'next/navigation';
import MayneMilesExplainer from '@/components/membership/MayneMilesExplainer';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { asMayneMiles, creditSummary } from '@/lib/mayne-credits';
import { otwFeatures } from '@/lib/otw-config';
import { formatCents } from '@/lib/service-quote';

export const dynamic = 'force-dynamic';
const LABELS: Record<string, string> = { ISSUE: 'Membership credit', REDEEM: 'Used for service', RESTORE: 'Returned to you', REVOKE: 'Membership payment refunded', ADJUST: 'OTW adjustment', EXPIRE: 'Promotional credit ended' };
const date = (value: Date) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Indiana/Indianapolis' }).format(value);

export default async function MayneMilesPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/mayne-miles');
  const db = getPrisma();
  const data = await Promise.all([
    creditSummary(db, user.id),
    db.mayneCreditOperation.findMany({ where: { userId: user.id }, include: { entries: { select: { amountCents: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]).catch(() => null);
  const summary = data?.[0];
  return (
    <div className="space-y-6">
      <OtwSectionHeader title="Mayne Miles" subtitle="Your credit for OTW service." />
      {!data || !summary || (!data[1].length && !otwFeatures().mayneCredits) ? (
        <p className="rounded-2xl border border-border/70 bg-card p-5">Credit memberships are not on sale yet, so there is no balance to show. <a className="underline" href="/pricing#membership-waitlist">Join the waitlist</a></p>
      ) : (
        <>
          <section className="rounded-2xl border border-otwGold/40 bg-card p-5">
            <p className="text-4xl font-bold">{asMayneMiles(summary.totalCents)} Mayne Miles</p>
            <p className="mt-1 text-lg">{formatCents(summary.totalCents)} of OTW service</p>
            <p className="mt-3 text-sm text-muted-foreground">{formatCents(summary.purchasedCents)} you paid for, {formatCents(summary.promotionalCents)} promotional</p>
            <ul className="mt-2 text-sm text-muted-foreground">
              {summary.lots.filter(lot => lot.kind === 'PROMO' && lot.expiresAt).map(lot => <li key={lot.id}>{formatCents(lot.remainingCents)} promotional, {otwFeatures().creditExpiration ? 'available until' : 'planned end date'} {date(lot.expiresAt!)}</li>)}
            </ul>
          </section>
          <section>
            <h2 className="text-lg font-semibold">History</h2>
            <ul className="mt-2 divide-y divide-border/70 rounded-2xl border border-border/70 bg-card px-5 text-sm">
              {data[1].map(row => (
                <li key={row.key} className="flex justify-between gap-4 py-3"><span>{LABELS[row.type] ?? row.type}<br /><span className="text-muted-foreground">{date(row.createdAt)}</span></span>
                  <span className="tabular-nums">{formatCents(row.entries.reduce((sum, entry) => sum + entry.amountCents, 0))}</span></li>
              ))}
              {data[1].length ? null : <li className="py-3">Nothing yet.</li>}
            </ul>
          </section>
        </>
      )}
      <MayneMilesExplainer />
    </div>
  );
}
