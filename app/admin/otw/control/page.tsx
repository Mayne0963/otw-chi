import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import ActionForm, { field } from '@/components/admin/ActionForm';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { costsConfigured, getOtwConfig, membershipSalesActive, otwFeatures } from '@/lib/otw-config';
import { formatCents } from '@/lib/service-quote';
import { routeInvoicingActive } from '@/lib/route-billing';
import { reviewBusinessRoute } from '@/lib/service-economics';
import { changeCredits, saveConfig } from '../actions';

export const dynamic = 'force-dynamic';

const SECTIONS: Record<string, [title: string, help: string]> = {
  services: ['Service prices', 'In cents. “base” is the start price.'], urgency: ['Urgency', 'In cents.'], extras: ['Extras', 'Amounts in cents. Hours use a 24-hour clock.'],
  costs: ['Costs and margin', 'Private. Rates are decimals: 0.25 is 25%. Reposition rate is unpaid miles for each trip mile.'], plans: ['Memberships', 'In cents. 300 cents of credit is one Mayne Mile.'],
  creditDays: ['Promotional credit, in days', ''], routes: ['Business routes', 'Prices in cents.'], routeTerms: ['Business route terms', 'Amounts in cents.'],
  extend: ['OTW Extend limits', 'In cents.'], serviceArea: ['Service area', 'Center point and distance in miles.'], availability: ['Availability', 'Turn a request type off when you cannot take it.'],
};
const label = (key: string) => key.replace(/([A-Z])/g, ' $1').replace(/ cents\b/i, '').replace(/^./, c => c.toUpperCase());

function Fields({ value, path }: { value: unknown; path: string[] }) {
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    const nested = entries.some(([, child]) => child && typeof child === 'object');
    return <div className={nested ? 'space-y-4' : 'grid grid-cols-2 gap-3 md:grid-cols-4'}>
      {entries.map(([key, child]) => child && typeof child === 'object'
        ? <fieldset key={key}><legend className="mb-1 text-sm font-semibold">{key}</legend><Fields value={child} path={[...path, key]} /></fieldset>
        : <Fields key={key} value={child} path={[...path, key]} />)}
    </div>;
  }
  const name = path.join('.');
  if (typeof value === 'boolean') return <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={name} defaultChecked={value} className="h-5 w-5" />{label(path.at(-1)!)}</label>;
  return <label className="block space-y-1 text-xs"><span>{label(path.at(-1)!)}</span><input name={name} type="number" step="any" required defaultValue={String(value)} className={field} /></label>;
}

export default async function ControlPage() {
  await requireRole(['ADMIN']);
  const db = getPrisma();
  const { config, version } = await getOtwConfig(db);
  const features = otwFeatures();
  const stored = await Promise.all([
    db.otwConfigVersion.findMany({ orderBy: { version: 'desc' }, take: 5, select: { version: true, reason: true, createdAt: true } }),
    db.otwAuditEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
    db.serviceQuote.findMany({ where: { status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, take: 200, select: { actuals: true, economics: true, priceCents: true } }),
    db.mayneCreditLot.groupBy({ by: ['kind'], _sum: { remainingCents: true } }),
    db.membershipCreditReversal.findMany({ where: { shortfallCents: { gt: 0 } }, orderBy: { updatedAt: 'desc' }, take: 50 }),
  ]).catch(() => null);
  const done = (stored?.[2] ?? []).filter(row => row.actuals).map(row => ({
    price: row.priceCents, actual: row.actuals as { contributionCents: number; drivingMiles: number; directCents: number; revenueCents: number },
    planned: (row.economics as { cost: { drivingMiles: number; directCents: number } }).cost,
  }));
  const sum = (pick: (row: (typeof done)[number]) => number) => done.reduce((total, row) => total + pick(row), 0);
  const revenue = sum(row => row.actual.revenueCents);
  const switches: Array<[string, boolean]> = [
    ['Membership sales', membershipSalesActive()], ['Mayne Miles credit', features.mayneCredits], ['Promotional expiration', features.creditExpiration], ['OTW Extend', features.extend], ['Route invoices (sandbox only)', routeInvoicingActive()],
  ];
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <OtwSectionHeader title="Prices and controls" subtitle={`Price version ${version}${version ? '' : ' (built in)'}`} />
        <div className="flex gap-4 text-sm"><Link className="underline" href="/admin/otw/quotes">Quotes</Link><Link className="underline" href="/admin/otw/extend">OTW Extend</Link></div>
      </div>
      {stored ? null : <p role="alert" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">The database update for these controls has not been applied. The site is using its built-in prices and nothing here can be saved yet.</p>}

      {stored && !costsConfigured(config) ? <p role="alert" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">Your costs have not been entered, so profit figures use samples and no quote or route can be created. Open “Costs and margin” below, enter your numbers and save.</p> : null}

      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Money switches</h2>
        <p className="mt-1 text-sm text-muted-foreground">These change only in Vercel, never from this page.</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">{switches.map(([name, on]) => <div key={name}><dt className="text-sm text-muted-foreground">{name}</dt><dd className="font-semibold">{on ? 'On' : 'Off'}</dd></div>)}</dl>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Results from completed quotes</h2>
        {done.length ? (
          <dl className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
            <div><dt className="text-sm text-muted-foreground">Service revenue</dt><dd className="text-xl font-semibold">{formatCents(revenue)}</dd></div>
            <div><dt className="text-sm text-muted-foreground">Contribution</dt><dd className="text-xl font-semibold">{formatCents(sum(row => row.actual.contributionCents))} ({Math.round(sum(row => row.actual.contributionCents) / Math.max(1, revenue) * 100)}%)</dd></div>
            <div><dt className="text-sm text-muted-foreground">Miles, actual and planned</dt><dd className="text-xl font-semibold">{Math.round(sum(row => row.actual.drivingMiles))} / {Math.round(sum(row => row.planned.drivingMiles))}</dd></div>
            <div><dt className="text-sm text-muted-foreground">Cost, actual and planned</dt><dd className="text-xl font-semibold">{formatCents(sum(row => row.actual.directCents))} / {formatCents(sum(row => row.planned.directCents))}</dd></div>
          </dl>
        ) : <p className="mt-2 text-sm">No completed quotes yet.</p>}
        <p className="mt-3 text-sm text-muted-foreground">Contribution is what is left after driving, paid time, direct costs and card fees. Insurance, software, taxes and other overhead still come out of it, so it is not net profit. Merchandise is never counted.
          {stored?.[3].length ? ` Unused Mayne Miles owed to customers: ${formatCents(stored[3].reduce((total, row) => total + (row._sum.remainingCents ?? 0), 0))}.` : ''}</p>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Business route check</h2>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[32rem] text-left text-sm">
          <thead><tr>{['Route', '4-week month', 'Average month', '5-week month'].map(head => <th key={head} className="py-2 pr-4 font-medium text-muted-foreground">{head}</th>)}</tr></thead>
          <tbody>{(['STARTER', 'REGULAR', 'DAILY'] as const).map(key => <tr key={key} className="border-t border-border/70"><td className="py-2 pr-4">{key}</td>
            {[4, 52 / 12, 5].map(weeks => { const r = reviewBusinessRoute(config, key, { weeks }); return <td key={weeks} className="py-2 pr-4">{formatCents(r.contributionCents)} ({Math.round(r.margin * 100)}%)</td>; })}</tr>)}</tbody>
        </table></div>
        <p className="mt-2 text-sm text-muted-foreground">Uses every included hour and mile, the unpaid driving allowance, and card payment.</p>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Change a Mayne Miles balance</h2>
        <ActionForm key={version} action={changeCredits} submit="Save balance change" className="mt-3 grid gap-3 md:grid-cols-2">
          <input type="hidden" name="key" value={randomUUID()} />
          <label className="space-y-1 text-sm"><span>Customer email</span><input name="email" type="email" className={field} /></label>
          <label className="space-y-1 text-sm"><span>Dollars to add (use a minus sign to remove)</span><input name="amount" className={field} placeholder="15.00" /></label>
          <label className="space-y-1 text-sm"><span>Or: refunded Stripe invoice to reverse</span><input name="invoiceId" className={field} placeholder="in_…" /></label>
          <label className="space-y-1 text-sm"><span>Reason</span><input name="reason" required minLength={5} className={field} /></label>
        </ActionForm>
      </section>

      {stored?.[4].length ? <section className="rounded-2xl border border-amber-500/50 bg-card p-5">
        <h2 className="text-lg font-semibold">Refunds that need you</h2>
        <p className="mt-1 text-sm text-muted-foreground">These members spent credit before their membership payment was refunded or disputed. Nothing is charged automatically.</p>
        <ul className="mt-3 divide-y divide-border/70 text-sm">{stored[4].map(row => <li key={row.invoiceId} className="py-2">{row.invoiceId}: {formatCents(row.shortfallCents)} already spent, {formatCents(row.removedCents)} removed</li>)}</ul>
      </section> : null}

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Edit prices and rules</h2>
        <ActionForm key={'config' + version} action={saveConfig} submit="Save new version">
          <input type="hidden" name="version" value={version} />
          {Object.entries(config).map(([key, value]) => (
            <details key={key} className="rounded-2xl border border-border/70 bg-card p-4">
              <summary className="cursor-pointer font-medium">{SECTIONS[key]?.[0] ?? key}</summary>
              <div className="mt-3 space-y-3"><p className="text-sm text-muted-foreground">{SECTIONS[key]?.[1]}</p><Fields value={value} path={[key]} /></div>
            </details>
          ))}
          <label className="block space-y-1 text-sm"><span>Reason for the change</span><input name="reason" required minLength={5} className={field} /></label>
        </ActionForm>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Recent changes</h2>
        <ul className="mt-2 divide-y divide-border/70 text-sm">
          {(stored?.[1] ?? []).map(event => <li key={event.id} className="py-2">{event.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC: {event.action.toLowerCase().replaceAll('_', ' ')}{event.reason ? `. ${event.reason}` : ''}</li>)}
          {stored?.[1].length ? null : <li className="py-2">No changes recorded.</li>}
        </ul>
      </section>
    </div>
  );
}
