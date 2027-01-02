import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import ActionForm, { field } from '@/components/admin/ActionForm';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { readTerms, routeInvoicingActive } from '@/lib/route-billing';
import type { validateBusinessRoute } from '@/lib/service-economics';
import { formatCents } from '@/lib/service-quote';
import { addRoute, updateRoute } from '../actions';

export const dynamic = 'force-dynamic';

const Field = ({ label, name, ...input }: { label: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) =>
  <label className="space-y-1 text-sm"><span>{label}</span><input name={name} className={field} {...input} /></label>;

export default async function RoutesPage() {
  await requireRole(['ADMIN']);
  const routes = await getPrisma().businessRoute.findMany({
    include: { visits: { orderBy: { servedOn: 'desc' }, take: 8 }, invoices: { orderBy: { period: 'desc' }, take: 6 } }, orderBy: { createdAt: 'desc' }, take: 50,
  }).catch(() => null);
  return (
    <div className="space-y-6">
      <OtwSectionHeader title="Business routes" subtitle="Check the profit, log each visit, and prepare the monthly invoice." />
      <p className="rounded-md border border-border/70 bg-card p-3 text-sm">
        {routes ? '' : 'The database update has not been applied yet. '}
        {routeInvoicingActive() ? 'Sandbox invoicing is on. These are practice invoices and no customer is charged.' : 'Invoicing is off. There is no live billing.'}
      </p>
      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Add a route</h2>
        <ActionForm action={addRoute} submit="Check and save route" className="mt-3 grid gap-3 md:grid-cols-2">
          <Field label="Business" name="businessName" required /><Field label="Contact name" name="contactName" required />
          <Field label="Contact email" name="contactEmail" type="email" required />
          <label className="space-y-1 text-sm"><span>Plan</span><select name="plan" className={field}><option value="STARTER">Starter, 1 visit a week</option><option value="REGULAR">Regular, 3 a week</option><option value="DAILY">Daily, 5 a week</option></select></label>
          <Field label="Miles to the first stop and back from the last, each visit" name="unpaidMiles" type="number" step="0.1" min="0" required />
          <Field label="First month" name="startsOn" type="month" required />
        </ActionForm>
      </section>
      {(routes ?? []).map(route => {
        const terms = readTerms(route);
        const check = route.validation as unknown as ReturnType<typeof validateBusinessRoute>;
        const step = (name: string, submit: string, children: ReactNode) => <ActionForm key={name + route.status} action={updateRoute} submit={submit} className="grid items-end gap-3 border-t border-border/70 pt-4 sm:grid-cols-2 md:grid-cols-4">
          <input type="hidden" name="routeId" value={route.id} /><input type="hidden" name="step" value={name} /><input type="hidden" name="key" value={randomUUID()} />{children}</ActionForm>;
        return (
          <section key={route.id} className="space-y-4 rounded-2xl border border-border/70 bg-card p-5 text-sm">
            <h2 className="text-lg font-semibold">{route.businessName}: {route.plan.toLowerCase()}, {route.status.toLowerCase()}</h2>
            <p>{formatCents(route.monthlyCents)} a month. Includes {terms.visitsPerWeek} {terms.visitsPerWeek === 1 ? 'visit' : 'visits'} a week, {terms.minutesPerVisit} minutes and {terms.stopsPerVisit} stops a visit, {terms.milesPerMonth} miles a month. Extra: {formatCents(terms.mileCents)} a mile, {formatCents(terms.stopCents)} a stop, {formatCents(terms.hourCents)} an hour.</p>
            <p>Left after costs with everything used: {(['four', 'average', 'five'] as const).map(month => `${month === 'average' ? 'average month' : month + '-week month'} ${formatCents(check[month].contributionCents)} (${Math.round(check[month].margin * 100)}%)`).join(', ')}. {check.passes ? 'Passes the floor.' : 'Below the floor in at least one month.'}{route.overrideReason ? ` Owner reason: ${route.overrideReason}` : ''}</p>
            {route.visits.length ? <ul className="list-disc pl-5">{route.visits.map(visit => <li key={visit.id}>{visit.servedOn.toISOString().slice(0, 10)}: {visit.mileTenths / 10} miles, {visit.minutes} minutes, {visit.stops} stops{visit.approvalNote ? `. Extra approved: ${visit.approvalNote}` : ''}</li>)}</ul> : null}
            {route.invoices.length ? <ul className="list-disc pl-5">{route.invoices.map(invoice => <li key={invoice.id}>{invoice.period}: {formatCents(invoice.totalCents)}, {invoice.status.toLowerCase()}{invoice.livemode ? '' : ' (sandbox)'}{invoice.lastError ? `. ${invoice.lastError}` : ''}</li>)}</ul> : null}
            {route.status === 'ACTIVE' ? step('visit', 'Save visit', <>
              <Field label="Date" name="servedOn" type="date" required /><Field label="Route miles" name="miles" type="number" step="0.1" min="0" required />
              <Field label="Minutes, first stop to last" name="minutes" type="number" min="0" required /><Field label="Stops" name="stops" type="number" min="0" required />
              <Field label="Extra miles approved" name="approvedMiles" type="number" step="0.1" min="0" /><Field label="Extra minutes approved" name="approvedMinutes" type="number" min="0" />
              <Field label="Extra stops approved" name="approvedStops" type="number" min="0" /><Field label="Who approved it, and when" name="approvalNote" /></>) : null}
            {route.status === 'ACTIVE' && routeInvoicingActive() ? step('invoice', 'Prepare last month’s sandbox invoice', null) : null}
            {route.status !== 'ENDED' ? <>{route.status === 'ACTIVE' ? step('PAUSED', 'Pause route', <Field label="Reason" name="reason" required />) : step('ACTIVE', 'Start route', <Field label="Written agreement or reason" name="reason" required />)}{step('ENDED', 'End route', <Field label="Reason" name="reason" required />)}</> : null}
          </section>
        );
      })}
    </div>
  );
}
