import Link from 'next/link';
import { Check } from 'lucide-react';
import OtwCard from '@/components/ui/otw/OtwCard';
import { BUSINESS_ROUTE_RATE, businessRoutes } from '@/lib/business-routes';

export default function BusinessRoutes() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">
        Scheduled pickups and deliveries for your business, from {BUSINESS_ROUTE_RATE.hourly} an hour with
        a {BUSINESS_ROUTE_RATE.minimumHours}-hour minimum. OTW confirms your stops, schedule and final price before service starts.
      </p>
      <div className="grid gap-6 md:grid-cols-3">
        {businessRoutes.map(route => (
          <OtwCard key={route.id} className="flex flex-col">
            <div className="flex flex-1 flex-col p-6">
              <h3 className="text-2xl font-semibold text-white">{route.name}</h3>
              <p className="mt-1 text-lg text-white/70">{route.price}</p>
              <ul className="mb-8 mt-4 flex-1 space-y-3">
                {route.features.map(feature => (
                  <li key={feature} className="flex items-start gap-2 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-otwGold" />
                    <span className="text-white/80">{feature}</span>
                  </li>
                ))}
              </ul>
              <Link
                href="/pricing#business-route"
                className="inline-flex h-11 items-center justify-center rounded-md bg-otwGold px-5 text-sm font-semibold text-black hover:bg-otwGold/90"
              >
                Request a Route
              </Link>
            </div>
          </OtwCard>
        ))}
      </div>
    </div>
  );
}
