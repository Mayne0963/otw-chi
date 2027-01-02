import { notFound, redirect } from 'next/navigation';
import ActionForm, { field } from '@/components/admin/ActionForm';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { getOtwConfig, otwFeatures } from '@/lib/otw-config';
import { EXTEND_CATEGORIES, extendDueCents, extendEligibility } from '@/lib/otw-extend';
import { formatCents } from '@/lib/service-quote';
import { askExtend } from './actions';

export const dynamic = 'force-dynamic';
const STATUS: Record<string, string> = {
  REQUESTED: 'Waiting for OTW to review', APPROVED: 'Approved. OTW will buy your items.', PURCHASED: 'Bought. Pay at delivery.', PAYMENT_FAILED: 'Payment is overdue. Please contact OTW.',
  COLLECTED: 'Paid', DISCREPANCY: 'Paid', RECONCILED: 'Paid and closed', RETURNED: 'Items returned', CANCELED: 'Canceled',
};

export default async function ExtendPage() {
  if (!otwFeatures().extend) notFound();
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/extend');
  const db = getPrisma();
  const { config } = await getOtwConfig(db);
  const [eligibility, advances, quotes] = await Promise.all([
    extendEligibility(db, user.id, config), db.extendAdvance.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    db.serviceQuote.findMany({ where: { userId: user.id, status: 'ACCEPTED' }, orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);
  return (
    <div className="max-w-2xl space-y-6">
      <OtwSectionHeader title="OTW Extend" subtitle="OTW buys your approved items and you pay for them at delivery." />
      {advances.map(advance => (
        <section key={advance.id} className="rounded-2xl border border-border/70 bg-card p-5">
          <p className="font-semibold">{STATUS[advance.status] ?? advance.status}</p>
          <p className="mt-1 text-sm">Maximum {formatCents(advance.ceilingCents)}{advance.merchandiseCents ? `. Items ${formatCents(advance.merchandiseCents - advance.refundedCents)}, service ${formatCents(advance.serviceCents)}, Mayne Miles ${formatCents(-advance.creditsCents)}. Total to pay ${formatCents(extendDueCents(advance))}.` : '.'}</p>
        </section>
      ))}
      {eligibility.eligible ? (
        <ActionForm action={askExtend} submit="Send request" className="space-y-5 rounded-2xl border border-border/70 bg-card p-5">
          <p>Your limit is {formatCents(eligibility.limitCents)}.</p>
          <label className="block space-y-1 text-sm"><span>What are you buying?</span><select name="category" className={field}>{Object.entries(EXTEND_CATEGORIES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
          {quotes.length ? <label className="block space-y-1 text-sm"><span>Delivery quote</span><select name="quoteId" className={field}>{quotes.map(quote => <option key={quote.id} value={quote.id}>{formatCents(quote.priceCents)}, {quote.createdAt.toISOString().slice(0, 10)}</option>)}</select></label> : null}
          {Array.from({ length: 6 }, (_, i) => (
            <fieldset key={i} className="grid grid-cols-2 gap-3 border-t border-border/70 pt-4 sm:grid-cols-4">
              <legend className="sr-only">Item {i + 1}</legend>
              <label className="col-span-2 space-y-1 text-sm"><span>Item {i + 1}</span><input name="name" required={i === 0} maxLength={160} className={field} /></label>
              <label className="space-y-1 text-sm"><span>How many</span><input name="quantity" type="number" min="1" max="100" defaultValue="1" className={field} /></label>
              <label className="space-y-1 text-sm"><span>Most you’ll pay each ($)</span><input name="price" inputMode="decimal" required={i === 0} className={field} /></label>
              <label className="col-span-2 space-y-1 text-sm sm:col-span-4"><span>OK to replace with (optional)</span><input name="substitute" maxLength={160} className={field} /></label>
            </fieldset>
          ))}
          <p className="text-sm text-muted-foreground">Gift cards, cash, alcohol, tobacco, medicine and other restricted items are not included.</p>
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="approved" required className="mt-0.5 h-5 w-5" /><span>I approve these items, replacements and maximum prices, and I will pay in full before the items are handed over.</span></label>
        </ActionForm>
      ) : (
        <section className="rounded-2xl border border-border/70 bg-card p-5">
          <p className="font-semibold">You can’t use OTW Extend yet. Still needed:</p>
          <ul className="mt-2 list-disc pl-5 text-sm">{eligibility.missing.map(item => <li key={item}>{item}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
