import type { Metadata } from 'next';
import Link from 'next/link';
import LaunchNotice from '@/components/LaunchNotice';
import OtwLeadCaptureCard from '@/components/analytics/OtwLeadCaptureCard';
import EstimateCalculator from '@/components/estimate/EstimateCalculator';
import BusinessRoutes from '@/components/membership/BusinessRoutes';
import MayneMilesExplainer from '@/components/membership/MayneMilesExplainer';
import PlanCards, { WaitlistLink } from '@/components/membership/PlanCards';
import PlanCheckoutButton from '@/components/membership/PlanCheckoutButton';
import { ExtrasTable, PriceTable } from '@/components/membership/PriceTable';
import TrustedClient from '@/components/membership/TrustedClient';
import { businessRoutesFor } from '@/lib/business-routes';
import { consumerPlansFor, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';
import { getPrisma } from '@/lib/db';
import { getOtwConfig, membershipSalesActive } from '@/lib/otw-config';
import { stagingMembershipCheckoutAvailable } from '@/lib/staging-membership';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'OTW prices in Fort Wayne: one-time deliveries and errands, urgent service, business routes and memberships.',
  alternates: { canonical: '/pricing' },
};

export const dynamic = 'force-dynamic';

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ plan?: string; route?: string }> }) {
  const { plan: chosenPlan, route: chosenRoute } = await searchParams;
  const prisma = getPrisma();
  const { config } = await getOtwConfig(prisma);
  const plans = consumerPlansFor(config);
  const routes = businessRoutesFor(config);
  const priceIds = consumerPriceIdsFromEnv();
  const salesOpen = membershipSalesActive() && stagingMembershipCheckoutAvailable() &&
    Boolean(process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  const records = salesOpen ? await prisma.membershipPlan.findMany({
    where: { name: { in: plans.map(plan => plan.name) } }, select: { id: true, name: true, stripePriceId: true },
  }).catch(() => {
    console.error('Pricing membership catalog unavailable');
    return [];
  }) : [];

  return (
    <div className="space-y-14">
      <header className="space-y-3 text-center">
        <h1 className="text-4xl font-bold sm:text-5xl">Pricing</h1>
        <p className="mx-auto max-w-xl text-muted-foreground">You see an estimate first. OTW confirms your price, and you approve it before anyone is sent.</p>
        <LaunchNotice />
      </header>

      <section id="estimate" className="scroll-mt-28 space-y-4">
        <h2 className="text-2xl font-semibold">Get your estimate</h2>
        <EstimateCalculator />
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">One-time service</h2>
        <PriceTable config={config} />
        <p className="text-sm text-muted-foreground">Miles run from pickup to dropoff, including your stops, and are rounded to the nearest tenth. Each mile is charged once.</p>
      </section>

      <section id="extras" className="scroll-mt-28 space-y-4">
        <h2 className="text-2xl font-semibold">Urgent service and extras</h2>
        <ExtrasTable config={config} />
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Business routes</h2>
        <BusinessRoutes config={config} />
        <div id="business-route" className="mx-auto max-w-3xl scroll-mt-28 pt-2">
          <OtwLeadCaptureCard
            key={chosenRoute} title="Request a business quote" subtitle="Tell us where the route goes and when. OTW replies with a written quote."
            interestType="BUSINESS_ACCOUNT" ctaLabel="Request a business quote" compact defaultChoice={chosenRoute?.toUpperCase()}
            routes={[...routes.map(route => ({ value: route.key, label: `${route.name}, ${route.price}` })), { value: 'CUSTOM', label: 'Custom route' }]}
          />
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-2xl font-semibold">Memberships</h2>
          <Link href="/pricing/compare" className="text-sm underline">Compare memberships</Link>
        </div>
        {salesOpen ? null : <p className="text-sm text-muted-foreground">Memberships are not on sale yet. Join the waitlist and OTW will contact you when they open. Joining is free.</p>}
        <PlanCards plans={plans} action={plan => {
          const record = records.find(row => row.name === plan.name);
          const priceId = record?.stripePriceId ?? priceIds[plan.code];
          return salesOpen && priceId
            ? <PlanCheckoutButton plan={plan.code} planId={record?.id} priceId={priceId} className="w-full">Choose Plan</PlanCheckoutButton>
            : <WaitlistLink plan={plan} />;
        }} />
        <MayneMilesExplainer />
        <div id="membership-waitlist" className="mx-auto max-w-3xl scroll-mt-28 pt-2">
          <OtwLeadCaptureCard
            key={chosenPlan} title="Join the membership waitlist" subtitle="No payment and no commitment." interestType="MEMBERSHIP_INTEREST"
            ctaLabel="Join the membership waitlist" compact defaultChoice={chosenPlan?.toUpperCase()}
            waitlistPlans={[...plans.map(plan => ({ value: plan.key, label: `${plan.name}, ${plan.price}` })), { value: 'UNDECIDED', label: 'Not sure yet' }]}
          />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Trusted clients</h2>
        <TrustedClient />
      </section>
    </div>
  );
}
