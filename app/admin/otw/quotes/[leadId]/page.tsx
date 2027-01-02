import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import ActionForm, { field } from '@/components/admin/ActionForm';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { readPreferences } from '@/lib/customer-preferences';
import { getPrisma } from '@/lib/db';
import { describeLead, leadDetails } from '@/lib/lead-notification';
import { getOtwConfig, type ServiceKey } from '@/lib/otw-config';
import { estimateDirectCost, evaluatePrice } from '@/lib/service-economics';
import { formatCents, fromServiceTime, SERVICE_NAMES, toServiceTime, URGENCY, URGENCY_NAMES } from '@/lib/service-quote';
import { leadOwner, quoteInputSchema, reviewForCustomer } from '@/lib/service-quotes';
import { createQuote, updateQuote } from '../../actions';

export const dynamic = 'force-dynamic';
const SERVICES: Record<string, ServiceKey> = { FOOD_DELIVERY: 'FOOD', STORE_PICKUP: 'STORE', FRAGILE_ITEM: 'FRAGILE', PERSONAL_ERRAND: 'CONCIERGE', RIDE_SERVICE: 'RIDE' };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm"><span>{label}</span>{children}</label>;
}

export default async function LeadQuotePage({ params, searchParams }: { params: Promise<{ leadId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole(['ADMIN']);
  const [{ leadId }, query] = await Promise.all([params, searchParams]);
  const db = getPrisma();
  const lead = await db.otwLead.findUnique({ where: { id: leadId } });
  if (!lead) notFound();
  const { config } = await getOtwConfig(db);
  const m = (lead.metadata ?? {}) as Record<string, unknown>;
  const userId = leadOwner(lead.metadata);
  const quotes = await db.serviceQuote.findMany({ where: { leadId }, orderBy: { revision: 'desc' } }).catch(() => null);
  const preferences = userId ? await db.customerPreference.findUnique({ where: { userId } }).catch(() => null) : null;
  const num = (value: unknown) => typeof value === 'number' ? value : 0;
  const scheduled = typeof m.scheduledFor === 'string' ? new Date(m.scheduledFor) : new Date();
  // Saved only when a real road route was found for the request.
  const road = (m.profitEstimate as { route?: { drivingMiles: number; drivingMinutes: number } | null } | null)?.route ?? null;
  const checked = query.checked === '1';
  const v = {
    serviceType: query.serviceType ?? SERVICES[lead.serviceType ?? ''] ?? 'FOOD', serviceMiles: query.serviceMiles ?? (num(m.estimatedMiles) ? num(m.estimatedMiles).toFixed(1) : ''),
    serviceAt: query.serviceAt ?? toServiceTime(Number.isNaN(scheduled.getTime()) ? new Date() : scheduled), urgency: query.urgency ?? String(m.urgency ?? 'SCHEDULED'),
    extraStops: query.extraStops ?? String(Array.isArray(m.intermediateStops) ? m.intermediateStops.length : 0), shoppingMinutes: query.shoppingMinutes ?? String(num(m.shoppingMinutes)),
    waitingMinutes: query.waitingMinutes ?? '0', dedicatedHours: query.dedicatedHours ?? String(num(m.dedicatedHours) || 1),
    returnOrExchange: checked ? query.returnOrExchange === 'on' : m.returnOrExchange === true, specialHandling: checked ? query.specialHandling === 'on' : m.specialHandling === true,
    drivingMiles: query.drivingMiles ?? (road ? road.drivingMiles.toFixed(1) : ''), drivingMinutes: query.drivingMinutes ?? (road ? String(Math.ceil(road.drivingMinutes)) : ''), otherCosts: query.otherCosts ?? '',
  };
  const input = quoteInputSchema.safeParse({
    serviceType: v.serviceType, serviceMiles: Number(v.serviceMiles), serviceAt: fromServiceTime(v.serviceAt), urgency: v.urgency, extraStops: Number(v.extraStops), shoppingMinutes: Number(v.shoppingMinutes),
    waitingMinutes: Number(v.waitingMinutes), dedicatedHours: Number(v.dedicatedHours), returnOrExchange: v.returnOrExchange, specialHandling: v.specialHandling,
  });
  const route = Number(v.drivingMiles) > 0 && Number(v.drivingMinutes) > 0 ? { drivingMiles: Number(v.drivingMiles), drivingMinutes: Number(v.drivingMinutes) } : undefined;
  const otherCents = Math.max(0, Math.round(Number(v.otherCosts) * 100)) || 0;
  const result = input.success && v.serviceMiles ? await reviewForCustomer(db, config, input.data, userId, { route, otherCents }).catch(() => null) : null;
  const floor = result && input.success ? Math.max(result.review.floorCents, config.services[input.data.serviceType].minimum) : 0;
  const recommended = result ? Math.max(result.review.recommendedCents, floor) : 0;
  const suggested = result ? Math.max(result.published.totalCents, Math.ceil(floor / 100) * 100) : 0;
  const economics = result && input.success ? evaluatePrice(config, estimateDirectCost(config, input.data, route, otherCents).directCents, suggested, { method: 'CARD' }) : null;
  const active = quotes?.find(quote => ['ACCEPTED', 'COMPLETED'].includes(quote.status));
  const tripFields = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Field label="Service"><select name="serviceType" defaultValue={v.serviceType} className={field}>{Object.entries(SERVICE_NAMES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <Field label="Trip miles"><input name="serviceMiles" type="number" step="any" min="0" required defaultValue={v.serviceMiles} className={field} /></Field>
      <Field label="Date and time"><input name="serviceAt" type="datetime-local" required defaultValue={v.serviceAt} className={field} /></Field>
      <Field label="Urgency"><select name="urgency" defaultValue={v.urgency} className={field}>{URGENCY.map(key => <option key={key} value={key}>{URGENCY_NAMES[key]}</option>)}</select></Field>
      <Field label="Extra stops"><input name="extraStops" type="number" min="0" defaultValue={v.extraStops} className={field} /></Field>
      <Field label="Shopping minutes"><input name="shoppingMinutes" type="number" min="0" defaultValue={v.shoppingMinutes} className={field} /></Field>
      <Field label="Waiting minutes"><input name="waitingMinutes" type="number" min="0" defaultValue={v.waitingMinutes} className={field} /></Field>
      <Field label="Dedicated hours"><input name="dedicatedHours" type="number" min="1" max="12" step="0.25" defaultValue={v.dedicatedHours} className={field} /></Field>
      <Field label="Total driving miles, there and back"><input name="drivingMiles" type="number" step="any" min="0" defaultValue={v.drivingMiles} className={field} /></Field>
      <Field label="Total driving minutes"><input name="drivingMinutes" type="number" step="any" min="0" defaultValue={v.drivingMinutes} className={field} /></Field>
      <Field label="Tolls, parking, other ($)"><input name="otherCosts" defaultValue={v.otherCosts} className={field} /></Field>
      <div className="space-y-2 self-end text-sm">
        <label className="flex gap-2"><input type="checkbox" name="returnOrExchange" defaultChecked={v.returnOrExchange} /> Return</label>
        <label className="flex gap-2"><input type="checkbox" name="specialHandling" defaultChecked={v.specialHandling} /> Special handling</label>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link href="/admin/otw/quotes" className="text-sm underline">All requests</Link>
      <OtwSectionHeader title={lead.name || lead.email || 'Request'} subtitle={describeLead(lead)} />
      {quotes ? null : <p role="alert" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">The database update for quotes has not been applied, so quotes cannot be saved yet.</p>}
      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <dl className="grid gap-x-8 gap-y-2 text-sm md:grid-cols-2">
          {([['Email', lead.email], ['Phone', lead.phone], ...leadDetails(lead.metadata), ['Message', lead.message]] as Array<[string, string | number | null]>).filter(([, value]) => value)
            .map(([name, value]) => <div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="break-words">{value}</dd></div>)}
          {preferences ? Object.entries(readPreferences(preferences.preferences)).filter(([, value]) => value && value !== 'ANY').map(([key, value]) =>
            <div key={key}><dt className="text-muted-foreground">Preference: {key.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd className="break-words">{value}</dd></div>) : null}
        </dl>
      </section>

      {active ? null : (
        <section className="space-y-5 rounded-2xl border border-border/70 bg-card p-5">
          <form className="space-y-4">
            <h2 className="text-lg font-semibold">1. Check the trip</h2>
            <input type="hidden" name="checked" value="1" />
            {tripFields}
            <button className="min-h-10 rounded-md border border-border px-5 text-sm font-semibold">Check cost</button>
          </form>
          {result && economics ? (
            <>
              <div className="grid gap-5 border-t border-border/70 pt-5 md:grid-cols-2">
                <dl className="space-y-1.5 text-sm">
                  {[['Published price', formatCents(result.published.totalCents)], ['Lowest sustainable price', formatCents(floor)], ['Price that meets your target', formatCents(recommended)],
                    [`Revenue at ${formatCents(suggested)}`, formatCents(economics.revenueCents)], ['Contribution', `${formatCents(economics.contributionCents)} (${(economics.margin * 100).toFixed(1)}%)`]]
                    .map(([name, value]) => <div key={name} className="flex justify-between gap-4 font-medium"><dt>{name}</dt><dd className="tabular-nums">{value}</dd></div>)}
                </dl>
                <dl className="space-y-1.5 text-sm">
                  {[['Driving', `${result.review.cost.drivingMiles} miles`], ['Paid time', `${result.review.cost.minutes} minutes`], ['Vehicle', formatCents(result.review.cost.vehicleCents)], ['Labor', formatCents(result.review.cost.laborCents)],
                    ['Card fee', formatCents(economics.processingCents)], ['Other costs', formatCents(otherCents)]].map(([name, value]) => <div key={name} className="flex justify-between gap-4"><dt>{name}</dt><dd className="tabular-nums">{value}</dd></div>)}
                </dl>
              </div>
              <p className="text-sm text-muted-foreground">{result.review.reasons.join(' ')} Contribution is before insurance, taxes and overhead.</p>
              {quotes && !route ? <p role="alert" className="text-sm font-medium">Enter the total driving miles and minutes above, including the way there and back. A quote cannot be sent without them.</p> : null}
              {quotes && route ? (
                <ActionForm key={JSON.stringify(v)} action={createQuote} submit="Save quote" className="space-y-4 border-t border-border/70 pt-5">
                  <h2 className="text-lg font-semibold">2. Send a price</h2>
                  <input type="hidden" name="leadId" value={leadId} />
                  <div hidden>{tripFields}</div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <Field label="Price ($)"><input name="price" required defaultValue={(suggested / 100).toFixed(2)} className={field} /></Field>
                    <Field label="Good for, in hours"><input name="validHours" type="number" min="1" max="720" defaultValue="48" className={field} /></Field>
                    <Field label="Note to the customer (needed if above their estimate)"><textarea name="customerNote" maxLength={500} className={field} /></Field>
                    <Field label="Owner only: reason for going below the lowest sustainable price"><textarea name="overrideReason" maxLength={500} className={field} /></Field>
                  </div>
                  <label className="flex gap-2 text-sm"><input type="checkbox" name="email" /> Email this quote to the customer</label>
                </ActionForm>
              ) : null}
            </>
          ) : <p className="text-sm">Enter the trip miles to see cost and price.</p>}
        </section>
      )}

      {(quotes ?? []).map(quote => {
        const actual = quote.actuals as { contributionCents: number; margin: number; drivingMiles: number; minutes: number } | null;
        const planned = (quote.economics as { cost: { drivingMiles: number; minutes: number } }).cost;
        const step = (name: string, submit: string, children: ReactNode) => <ActionForm key={name + quote.status} action={updateQuote} submit={submit} className="flex flex-wrap items-end gap-3 border-t border-border/70 pt-4">
          <input type="hidden" name="quoteId" value={quote.id} /><input type="hidden" name="step" value={name} /><input type="hidden" name="key" value={randomUUID()} />{children}</ActionForm>;
        return (
          <section key={quote.id} className="space-y-4 rounded-2xl border border-border/70 bg-card p-5 text-sm">
            <h2 className="text-lg font-semibold">Quote {quote.revision}: {formatCents(quote.priceCents)}, {quote.status.toLowerCase()}{quote.paidAt ? ', paid' : ''}</h2>
            <p>Price version {quote.configVersion}. Lowest sustainable price {formatCents(quote.floorCents)}.{quote.overrideReason ? ` Approved below it: ${quote.overrideReason}` : ''}{quote.creditsCents ? ` Mayne Miles used: ${formatCents(quote.creditsCents)}.` : ''}{quote.dueCents !== null ? ` Due: ${formatCents(quote.dueCents)}.` : ''}</p>
            {actual ? <p>Actual: {actual.drivingMiles} miles and {actual.minutes} minutes (planned {planned.drivingMiles} and {planned.minutes}). Contribution {formatCents(actual.contributionCents)} ({Math.round(actual.margin * 100)}%).</p> : null}
            {quote.status === 'ACCEPTED' ? step('complete', 'Save completed trip', <>
              <Field label="Miles driven"><input name="drivingMiles" type="number" step="any" min="0" required className={field} /></Field>
              <Field label="Minutes worked"><input name="minutes" type="number" min="0" required className={field} /></Field>
              <Field label="Other costs ($)"><input name="otherCosts" className={field} /></Field>
              <Field label="Paid by"><select name="paymentMethod" className={field}><option value="CARD">Card</option><option value="CASH">Cash</option></select></Field></>) : null}
            {['ACCEPTED', 'COMPLETED'].includes(quote.status) && !quote.paidAt ? step('paid', 'Record payment already received', <Field label="Amount ($)"><input name="amount" required className={field} /></Field>) : null}
            {quote.status === 'COMPLETED' && quote.creditsCents ? step('refund', 'Return Mayne Miles', <><Field label="Amount ($)"><input name="amount" required className={field} /></Field><Field label="Reason"><input name="reason" required className={field} /></Field></>) : null}
            {['SENT', 'ACCEPTED'].includes(quote.status) ? step('cancel', 'Cancel quote', <Field label="Reason"><input name="reason" required minLength={5} className={field} /></Field>) : null}
          </section>
        );
      })}
    </div>
  );
}
