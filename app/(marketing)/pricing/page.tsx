import { consumerPlans, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';
import Link from 'next/link';
import PlanCheckoutButton from '@/components/membership/PlanCheckoutButton';
import BusinessRoutes from '@/components/membership/BusinessRoutes';
import OtwCard from '@/components/ui/otw/OtwCard';
import { Check } from 'lucide-react';
import { getPrisma } from '@/lib/db';
import { getPriceTable } from '@/lib/pricing';
import { stagingMembershipCheckoutAvailable } from '@/lib/staging-membership';
import OtwLeadCaptureCard from '@/components/analytics/OtwLeadCaptureCard';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Delivery Options & Pricing',
  description:
    'OTW delivery options for Fort Wayne — request a one-time delivery when you need it, or choose a membership for recurring pickups, catering handoffs, and business dispatch.',
  alternates: { canonical: '/pricing' },
};

export const dynamic = 'force-dynamic';

const dollars = (cents: number) => '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0);

export default async function PricingPage() {
  const table = getPriceTable();
  const oneTimePrices = [
    { name: 'Food pickup', price: table.FOOD },
    { name: 'Store pickup or courier', price: table.STORE },
    { name: 'Fragile delivery', price: table.FRAGILE },
    { name: 'Concierge errand', price: table.CONCIERGE },
  ];
  const lowest = Math.min(...oneTimePrices.map(({ price }) => price.minimum));
  const prisma = getPrisma();
  const consumerPriceIds = consumerPriceIdsFromEnv();

  const planNames = [
    'OTW BASIC',
    'OTW PLUS',
    'OTW PRO',
    'OTW ELITE',
    'OTW BLACK',
  ];
  const planRecords = await prisma.membershipPlan.findMany({
    where: { name: { in: planNames } },
    select: { id: true, name: true, stripePriceId: true },
  }).catch(() => {
    console.error('Pricing membership catalog unavailable');
    return null;
  });
  const planMap = new Map(planRecords?.map((plan) => [plan.name, plan]));
  const checkoutAvailable =
    planRecords !== null &&
    process.env.OTW_MEMBERSHIP_SALES_ACTIVE === 'true' &&
    stagingMembershipCheckoutAvailable() &&
    Boolean(process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

  function renderConsumerCards() {
    return (
      <div className="grid gap-6 md:grid-cols-3">
        {consumerPlans.map((plan) => {
          const record = planMap.get(plan.name);
          const hasCheckoutPrice = Boolean(consumerPriceIds[plan.code] || record?.stripePriceId);
          const planDisabled = !checkoutAvailable || !hasCheckoutPrice;
          return (
            <OtwCard key={plan.code} className="relative flex flex-col">
              <div className="p-6 flex-1 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                  <h3 className="text-2xl font-semibold text-white">{plan.name}</h3>
                  <span className="text-lg text-white/60 whitespace-nowrap">{plan.price}</span>
                </div>

                <ul className="space-y-3 mb-8 flex-1">
                  {plan.features.map((feature, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <Check className="h-4 w-4 text-otwGold shrink-0 mt-0.5" />
                      <span className="text-white/80">{feature}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-auto">
                  <PlanCheckoutButton
                    plan={plan.code}
                    planId={record?.id}
                    priceId={record?.stripePriceId ?? consumerPriceIds[plan.code]}
                    disabled={planDisabled}
                    className="w-full"
                  >
                    {planDisabled ? 'Coming soon' : 'Choose Plan'}
                  </PlanCheckoutButton>
                </div>
              </div>
            </OtwCard>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="text-center space-y-2">
        <h1 className="text-4xl font-bold">Delivery Options</h1>
        <p className="text-white/70">Request one delivery when you need it, or set up a scheduled route for your business.</p>
        <div className="pt-1">
          <Link
            href="/pricing/compare"
            className="inline-flex h-9 items-center rounded-md border border-white/20 bg-white/5 px-3 text-xs font-semibold text-white/85 hover:bg-white/10"
          >
            Compare Memberships
          </Link>
        </div>
        {!checkoutAvailable && (
          <p className="text-xs text-amber-800 dark:text-amber-200">
            Online membership checkout is temporarily unavailable. You can still compare plans.
          </p>
        )}
      </div>

      <OtwCard className="border-otwGold/30 bg-otwGold/10">
        <div className="grid gap-5 p-6 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="text-2xl font-semibold text-white">One-Time Delivery</h2>
            <p className="mt-1 text-lg font-semibold text-otwGold">Starting at {dollars(lowest)}</p>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {oneTimePrices.map(({ name, price }) => (
                <div key={name}>
                  <dt className="font-semibold text-white">{name}</dt>
                  <dd className="text-white/75">
                    {dollars(price.base + price.serviceFee)} + {dollars(price.perMile)} a mile, {dollars(price.minimum)} minimum
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-sm text-white/75">
              Miles are counted from pickup to dropoff. Extra stops or long waits can add to the price.
              Send your request and OTW will confirm your final price before dispatch.
            </p>
          </div>
          <Link
            href="/order"
            className="inline-flex h-11 items-center justify-center rounded-md bg-otwGold px-5 text-sm font-semibold text-black hover:bg-otwGold/90"
          >
            Request Delivery
          </Link>
        </div>
      </OtwCard>

      <div className="space-y-4">
        <h2 className="text-2xl font-semibold">Business Routes</h2>
        <BusinessRoutes />
        <div id="business-route" className="mx-auto max-w-3xl scroll-mt-28 pt-2">
          <OtwLeadCaptureCard
            title="Request a Business Route"
            subtitle="Tell us your stops, the days you need and who handles your deliveries now."
            interestType="BUSINESS_ACCOUNT"
            ctaLabel="Request a Route"
            compact
          />
        </div>
      </div>

      <div className="space-y-4">
        <h2 className="text-2xl font-semibold">Memberships for recurring customers</h2>
        <p className="text-sm text-white/70">
          Planned monthly Mayne Miles are shown on each plan. Each delivery uses its miles plus a start charge: 4 for
          food or store pickup, 6 for fragile items and 7 for concierge. An 8-mile food delivery uses 12 Mayne Miles.
        </p>
        {renderConsumerCards()}
      </div>

      <div className="max-w-3xl mx-auto pt-2">
        <OtwLeadCaptureCard
          title="Ask About Memberships"
          subtitle="Not ready to subscribe yet? Leave your info and OTW will follow up."
          interestType="MEMBERSHIP_INTEREST"
          ctaLabel="Send Membership Interest"
          compact
        />
      </div>
    </div>
  );
}
