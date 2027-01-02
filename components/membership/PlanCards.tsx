import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { consumerPlansFor } from '@/lib/consumer-plans';

type Plan = ReturnType<typeof consumerPlansFor>[number];

export const waitlistHref = (code: string) => `/pricing?plan=${code}#membership-waitlist`;

export function WaitlistLink({ plan }: { plan: Plan }) {
  return (
    <a href={waitlistHref(plan.code)} className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-otwGold/60 px-4 py-2 text-center text-sm font-semibold text-foreground hover:bg-otwGold/10">
      Join the membership waitlist<span className="sr-only"> for {plan.name}</span>
    </a>
  );
}

export default function PlanCards({ plans, action, current }: { plans: Plan[]; action?: (plan: Plan) => ReactNode; current?: string | null }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {plans.map(plan => (
        <section key={plan.code} className={`flex flex-col rounded-2xl border bg-card/90 p-5 ${current === plan.name ? 'border-otwGold' : 'border-border/70'}`}>
          <h3 className="text-xl font-semibold">{plan.name}{current === plan.name ? ' (your plan)' : ''}</h3>
          <p className="mt-1 text-lg">{plan.price}</p>
          <ul className="mb-6 mt-4 flex-1 space-y-2.5">
            {plan.features.map(feature => (
              <li key={feature} className="flex items-start gap-2 text-sm">
                <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-otwGold" /><span>{feature}</span>
              </li>
            ))}
          </ul>
          {action ? action(plan) : <WaitlistLink plan={plan} />}
        </section>
      ))}
    </div>
  );
}
