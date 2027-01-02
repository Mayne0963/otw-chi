import type { OtwConfig } from '@/lib/otw-config';
import { formatCents, quoteService, SERVICE_NAMES } from '@/lib/service-quote';

const SERVICES = ['FOOD', 'STORE', 'FRAGILE', 'CONCIERGE'] as const;
// A weekday at noon, so examples carry no after-hours or holiday charge.
const WEEKDAY_NOON = new Date('2027-03-10T17:00:00Z');

export function PriceTable({ config }: { config: OtwConfig }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {SERVICES.map(key => {
        const { base, perMile, minimum } = config.services[key];
        return (
          <section key={key} className="rounded-2xl border border-border/70 bg-card/90 p-5">
            <h3 className="font-semibold">{SERVICE_NAMES[key]}</h3>
            <p className="mt-2 text-2xl font-bold">From {formatCents(minimum)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{formatCents(base)} + {formatCents(perMile)} a mile</p>
            <p className="mt-3 border-t border-border/70 pt-3 text-sm">8 miles: {formatCents(quoteService(config, { serviceType: key, serviceMiles: 8, serviceAt: WEEKDAY_NOON }).totalCents)}</p>
          </section>
        );
      })}
    </div>
  );
}

const clock = (hour: number) => `${hour % 12 || 12} ${hour % 24 < 12 ? 'am' : 'pm'}`;

export function UrgencyCards({ config }: { config: OtwConfig }) {
  const { urgency } = config;
  const tiers = [
    ['Scheduled', 'Included', 'Pick the day and time that suits you.'],
    ['Priority', '+' + formatCents(urgency.PRIORITY), 'Ahead of scheduled requests.'],
    ['Express', '+' + formatCents(urgency.EXPRESS), 'Ahead of Priority requests.'],
    ['OTW Rescue', '+' + formatCents(urgency.RESCUE), 'First in line for the next opening.'],
    ['Dedicated concierge', formatCents(urgency.dedicatedHourly) + ' an hour', 'Time reserved for you. One hour minimum.'],
  ];
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-border/70 rounded-2xl border border-border/70 bg-card/90 px-5">
        {tiers.map(([name, price, detail]) => (
          <div key={name} className="grid grid-cols-[1fr_auto] gap-x-4 py-3.5 sm:grid-cols-[14rem_1fr_auto]">
            <dt className="font-semibold">{name}</dt>
            <dd className="order-last col-span-2 text-sm text-muted-foreground sm:order-none sm:col-span-1 sm:text-base">{detail}</dd>
            <dd className="text-right font-semibold tabular-nums">{price}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        Every level depends on availability, and arrival times are not guaranteed. Only one level applies to a request.
        {' '}<strong className="text-foreground">OTW is not an emergency service. For a medical, police or fire emergency, call 911.</strong>
      </p>
    </div>
  );
}

export function ExtrasTable({ config }: { config: OtwConfig }) {
  const e = config.extras;
  const rows = [
    ['Extra stop', `${formatCents(e.additionalStop)} plus the miles`],
    ['Waiting', `First ${e.includedWaitingMinutes} minutes included, then ${formatCents(e.waitingPerMinute)} a minute`],
    ['Personal shopping', `${formatCents(e.shoppingPerMinute)} a minute, ${formatCents(e.shoppingMinimum)} minimum`],
    ['Return or exchange', `${formatCents(e.returnOrExchange)} plus miles and waiting`],
    [`After hours (before ${clock(e.dayStartsHour)} or from ${clock(e.dayEndsHour)})`, `+${formatCents(e.afterHours)}`],
    ['Holiday (replaces after hours)', `+${formatCents(e.holiday)}`],
    ['Special handling (included with fragile)', `From ${formatCents(e.specialHandling)}`],
  ];
  return (
    <div className="space-y-6">
      <UrgencyCards config={config} />
      <dl className="divide-y divide-border/70 rounded-2xl border border-border/70 bg-card/90 px-5 text-sm">
        {rows.map(([name, price]) => (
          <div key={name} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-3"><dt className="font-medium">{name}</dt><dd className="text-muted-foreground">{price}</dd></div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">Dedicated time already includes shopping, waiting, stops and returns. Holidays are New Year’s Day, Memorial Day, July 4, Labor Day, Thanksgiving and December 25.</p>
    </div>
  );
}
