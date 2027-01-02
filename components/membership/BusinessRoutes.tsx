import { Check } from 'lucide-react';
import { businessRoutesFor } from '@/lib/business-routes';
import type { OtwConfig } from '@/lib/otw-config';
import { formatCents } from '@/lib/service-quote';

export default function BusinessRoutes({ config }: { config: OtwConfig }) {
  const terms = config.routeTerms;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Scheduled pickups and deliveries for your business at {formatCents(terms.hourlyCents)} an hour, {terms.hoursPerVisit} hours minimum a visit.
        OTW confirms your stops, schedule and price in writing first, and sends one invoice a month.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {businessRoutesFor(config).map(route => (
          <section key={route.id} className="flex flex-col rounded-2xl border border-border/70 bg-card/90 p-5">
            <h3 className="text-xl font-semibold">{route.name}</h3>
            <p className="mt-1 text-lg">{route.price}</p>
            <ul className="mb-6 mt-4 flex-1 space-y-2.5">
              {route.features.map(feature => (
                <li key={feature} className="flex items-start gap-2 text-sm">
                  <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-otwGold" /><span>{feature}</span>
                </li>
              ))}
            </ul>
            <a href={`/pricing?route=${route.key.toLowerCase()}#business-route`} className="inline-flex min-h-11 items-center justify-center rounded-md bg-otwGold px-4 py-2 text-center text-sm font-semibold text-black hover:bg-otwGold/90">
              Request a business quote<span className="sr-only"> for the {route.name}</span>
            </a>
          </section>
        ))}
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>A visit runs from the first stop to the last. Driving between stops, loading and waiting all count toward the {terms.hoursPerVisit} hours.</li>
        <li>Waiting over {terms.includedWaitingMinutes} minutes at one stop may mean OTW moves on and reschedules it with you.</li>
        <li>The price is the same in four- and five-week months. Miles are shared across the month.</li>
        <li>Nothing extra is billed unless you approved it.</li>
      </ul>
      <p className="text-sm text-muted-foreground">Different needs? Choose “Custom route” in the quote form. Business Mayne Miles are route miles and never turn into personal credit.</p>
    </div>
  );
}
