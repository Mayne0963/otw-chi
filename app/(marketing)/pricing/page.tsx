import { consumerPlans, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';
import Link from 'next/link';
import PlanCheckoutButton from '@/components/membership/PlanCheckoutButton';
import BusinessPlansGrid from '@/components/membership/BusinessPlansGrid';
import OtwCard from '@/components/ui/otw/OtwCard';
import { Check } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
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

export default async function PricingPage({ searchParams }: { searchParams?: Promise<{ proposal?: string }> } = {}) {
  const query = await searchParams;
  const sourceLeadId = typeof query?.proposal === 'string' ? query.proposal : undefined;
  const prisma = getPrisma();
  const user = await getCurrentUser();
  const customerProfile = user
    ? await prisma.customerProfile.findUnique({
        where: { userId: user.id },
        select: { phone: true },
      }).catch(() => {
        console.warn('Pricing customer profile unavailable');
        return null;
      })
    : null;
  const consumerPriceIds = consumerPriceIdsFromEnv();

  const planNames = [
    'OTW BASIC',
    'OTW PLUS',
    'OTW PRO',
    'OTW ELITE',
    'OTW BLACK',
    'OTW BUSINESS CORE',
    'OTW BUSINESS PRO',
    'OTW TRUE',
    'OTW ENTERPRISE',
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

  const businessPlans = [
    {
      id: planMap.get('OTW BUSINESS CORE')?.id ?? null,
      name: 'OTW BUSINESS CORE',
      price: '$699 / month',
      features: ['Offices', 'Realtors', 'Clinics', 'Auto dealers'],
    },
    {
      id: planMap.get('OTW BUSINESS PRO')?.id ?? null,
      name: 'OTW BUSINESS PRO',
      price: '$1,199 / month',
      features: ['Priority dispatch', 'Dedicated rep', 'Custom rules'],
    },
    {
      id: planMap.get('OTW TRUE')?.id ?? null,
      name: 'OTW TRUE',
      price: 'Starting at $1,499 / month',
      features: [
        'Add/remove employees under one membership',
        'Free OTW BASIC home deliveries for all added employees',
        'Free job-site food delivery for employees',
        '2 free rides to/from work per employee each year',
        '2 free roadside assists to/from work per employee each year',
      ],
    },
    {
      id: planMap.get('OTW ENTERPRISE')?.id ?? null,
      name: 'OTW ENTERPRISE',
      price: 'Custom',
      features: ['Guaranteed response times', 'White-label potential', 'Multi-location support'],
    },
  ];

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
        <p className="text-white/70">Request one delivery when you need it, or use memberships for recurring support.</p>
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
            <p className="mt-1 text-lg font-semibold text-otwGold">Starting at $9.99</p>
            <p className="mt-2 text-sm text-white/75">
              For food pickup, catering handoff, store pickup, fragile delivery, or local business dispatch.
              Submit the pickup, dropoff, timing, and notes, and we&apos;ll confirm the final delivery fee before dispatch.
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
        <h2 className="text-2xl font-semibold">Memberships for recurring customers</h2>
        {renderConsumerCards()}
      </div>

      <div className="space-y-4" id="business-memberships">
        <h2 className="text-2xl font-semibold">Business</h2>
        {sourceLeadId && <p className="text-sm text-white/70">Proposal reference {sourceLeadId}. Choose a membership only if it suits your needs. Membership prices and benefits differ from service estimates. The requesting account must own the proposal to attach it for review. No agreement or payment is confirmed here.</p>}
        <BusinessPlansGrid
          sourceLeadId={sourceLeadId}
          plans={businessPlans}
          invoiceRequestsAvailable={planRecords !== null}
          requesterDefaults={{
            fullName: user?.name ?? null,
            email: user?.email ?? null,
            phone: customerProfile?.phone ?? null,
          }}
        />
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
