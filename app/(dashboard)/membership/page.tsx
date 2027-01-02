import { consumerPlansFor, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';
import Link from 'next/link';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import MayneMilesExplainer from '@/components/membership/MayneMilesExplainer';
import PlanCards, { WaitlistLink } from '@/components/membership/PlanCards';
import { getOtwConfig, membershipSalesActive } from '@/lib/otw-config';
import PlanCheckoutButton from '@/components/membership/PlanCheckoutButton';
import BusinessRoutes from '@/components/membership/BusinessRoutes';
import { getCurrentUser } from '@/lib/auth/roles';
import { getActiveSubscription } from '@/lib/membership';
import { getPrisma } from '@/lib/db';

export default async function MembershipPage() {
  const user = await getCurrentUser();
  const sub = user ? await getActiveSubscription(user.id) : null;
  const prisma = getPrisma();
  const { config } = await getOtwConfig(prisma);
  const plans = consumerPlansFor(config);
  const salesOpen = membershipSalesActive() && Boolean(process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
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
  });
  const planMap = new Map(planRecords.map((plan) => [plan.name, plan]));

  const currentPlanName = sub?.plan?.name ?? null;

  return (
    <OtwPageShell>
      <OtwSectionHeader
        title="Membership Plans"
        subtitle="Monthly service credit for people who use OTW often."
      />
      {user && (
        <Link href="/membership/agreements" className="mb-4 inline-block text-sm underline">
          Business agreements
        </Link>
      )}
      <div className="mt-4">
        <Link
          href="/pricing/compare"
          className="inline-flex h-9 items-center rounded-md border border-white/20 bg-white/5 px-3 text-xs font-semibold text-white/85 hover:bg-white/10"
        >
          Compare Memberships
        </Link>
      </div>

      <div className="mt-6 space-y-6">
        <div className="space-y-3">
          <h2 className="text-xl font-semibold">Personal</h2>
          <PlanCards plans={plans} current={currentPlanName} action={plan => {
            const record = planMap.get(plan.name);
            const priceId = record?.stripePriceId ?? consumerPriceIds[plan.code];
            if (currentPlanName === plan.name) return <span className="inline-flex min-h-11 items-center justify-center rounded-md border border-otwGold px-4 font-semibold">Active</span>;
            return salesOpen && priceId
              ? <PlanCheckoutButton plan={plan.code} planId={record?.id} priceId={priceId} className="w-full">Choose Plan</PlanCheckoutButton>
              : <WaitlistLink plan={plan} />;
          }} />
          <MayneMilesExplainer />
        </div>

        <div className="space-y-3">
          <h2 className="text-xl font-semibold">Business</h2>
          <BusinessRoutes config={config} />
        </div>
      </div>
    </OtwPageShell>
  );
}
