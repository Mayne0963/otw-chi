import type { Metadata } from 'next';
import Link from 'next/link';
import LaunchNotice from '@/components/LaunchNotice';
import OtwLeadCaptureCard from '@/components/analytics/OtwLeadCaptureCard';
import TrackedOtwButtonLink from '@/components/analytics/TrackedOtwButtonLink';
import EstimateCalculator from '@/components/estimate/EstimateCalculator';
import BusinessRoutes from '@/components/membership/BusinessRoutes';
import MayneMilesExplainer from '@/components/membership/MayneMilesExplainer';
import PlanCards from '@/components/membership/PlanCards';
import { PriceTable, UrgencyCards } from '@/components/membership/PriceTable';
import TrustedClient from '@/components/membership/TrustedClient';
import { consumerPlansFor } from '@/lib/consumer-plans';
import { getPrisma } from '@/lib/db';
import { getOtwConfig } from '@/lib/otw-config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: { absolute: 'OTW: Consider it handled. Delivery and concierge in Fort Wayne' },
  alternates: { canonical: '/' },
};

const questions = [
  ['Is the estimate my final price?', 'It is a starting point. OTW confirms your price, and if it is higher than your estimate we tell you why. Nothing moves until you approve it.'],
  ['Do I need a membership?', 'No. Anyone can request one-time service at the same prices.'],
  ['Does OTW pay for my order?', 'No. Please pay the store or restaurant first. OTW picks it up and brings it to you.'],
  ['How fast can you get here?', 'It depends on who is available. OTW tells you the expected timing before you approve your quote, and updates you if something changes.'],
];

export default async function HomePage() {
  const { config } = await getOtwConfig(getPrisma());
  return (
    <div className="space-y-16 py-4 sm:space-y-24 sm:py-8">
      <section className="mx-auto max-w-4xl space-y-6 text-center">
        <LaunchNotice />
        <h1 className="text-5xl font-bold uppercase leading-[0.95] tracking-tight sm:text-7xl">
          Consider it <span className="text-otwGold">handled.</span>
        </h1>
        <p className="text-xl sm:text-2xl">For the busy. The impatient. The unexpected.</p>
        <p className="mx-auto max-w-2xl text-muted-foreground">Deliveries, errands and business routes in Fort Wayne and Allen County.</p>
        <div className="flex flex-col justify-center gap-3 sm:flex-row sm:flex-wrap">
          <TrackedOtwButtonLink href="#estimate" ctaId="home_estimate" ctaLocation="home_hero" className="min-h-12 px-6 uppercase">Get my estimate</TrackedOtwButtonLink>
          <TrackedOtwButtonLink href="/order?urgency=rescue" ctaId="home_urgent" ctaLocation="home_hero" variant="red" className="min-h-12 px-6 uppercase">I need it handled now</TrackedOtwButtonLink>
          <TrackedOtwButtonLink href="/pricing#business-route" ctaId="home_business_quote" ctaLocation="home_hero" variant="ghost" className="min-h-12 px-6 uppercase">Request a business quote</TrackedOtwButtonLink>
        </div>
      </section>

      <section id="estimate" className="scroll-mt-28 space-y-4">
        <h2 className="text-3xl font-bold">Get your estimate</h2>
        <EstimateCalculator />
      </section>

      <section className="space-y-4">
        <h2 className="text-3xl font-bold">Need it sooner?</h2>
        <UrgencyCards config={config} />
        <TrackedOtwButtonLink href="/order?urgency=rescue" ctaId="home_urgent_section" ctaLocation="home_urgent" variant="red" className="min-h-12 px-6 uppercase">I need it handled now</TrackedOtwButtonLink>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-3xl font-bold">One-time service</h2>
          <Link href="/pricing" className="text-sm underline">See all prices</Link>
        </div>
        <PriceTable config={config} />
      </section>

      <section className="space-y-4">
        <h2 className="text-3xl font-bold">Business routes</h2>
        <BusinessRoutes config={config} />
      </section>

      <section className="space-y-4">
        <h2 className="text-3xl font-bold">Memberships</h2>
        <p className="text-muted-foreground">Not on sale yet. Join the waitlist for free, with no payment.</p>
        <PlanCards plans={consumerPlansFor(config)} />
        <MayneMilesExplainer />
      </section>

      <section className="space-y-4">
        <h2 className="text-3xl font-bold">Trusted clients</h2>
        <TrustedClient />
      </section>

      <section className="rounded-2xl bg-otwGold px-6 py-10 text-black sm:px-12 sm:py-14">
        <h2 className="text-3xl font-bold">Our promise</h2>
        <p className="mt-4 max-w-3xl text-lg sm:text-xl">
          When we accept your request, we take ownership of seeing it through. We communicate, follow up and keep you informed when circumstances change.
        </p>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-3xl font-bold">Common questions</h2>
          <Link href="/faq" className="text-sm underline">All questions</Link>
        </div>
        <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {questions.map(([question, answer]) => (
            <div key={question}><dt className="font-semibold">{question}</dt><dd className="mt-1 text-muted-foreground">{answer}</dd></div>
          ))}
        </dl>
      </section>

      <section id="business-partnership" className="mx-auto max-w-3xl scroll-mt-28 space-y-4">
        <OtwLeadCaptureCard title="Tell us what you need" subtitle="Ask a question or tell OTW about a partnership." interestType="GENERAL_CONTACT" ctaLabel="Send message" />
        <p className="text-center text-sm"><Link href="/order" className="underline">Ready now? Send a service request</Link></p>
      </section>
    </div>
  );
}
