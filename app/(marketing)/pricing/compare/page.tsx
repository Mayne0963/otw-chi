import Link from 'next/link';
import MembershipCompareBuilder, {
  type MembershipComparePlan,
} from '@/components/membership/MembershipCompareBuilder';
import { businessRoutesFor } from '@/lib/business-routes';
import { consumerPlansFor } from '@/lib/consumer-plans';
import { getPrisma } from '@/lib/db';
import { getOtwConfig, type OtwConfig } from '@/lib/otw-config';

export const dynamic = 'force-dynamic';

const comparePlans = (config: OtwConfig): MembershipComparePlan[] => [
  ...consumerPlansFor(config).map(plan => ({
    id: 'otw-' + plan.code,
    name: plan.name,
    section: 'consumer' as const,
    price: plan.price,
    users: '1',
    billing: 'Monthly',
    perks: plan.features,
  })),
  ...businessRoutesFor(config).map(route => ({
    id: route.id,
    name: route.name,
    section: 'business' as const,
    price: route.price,
    users: 'Your team',
    billing: 'Monthly invoice',
    perks: route.features,
  })),
];

export default async function CompareMembershipsPage() {
  const { config } = await getOtwConfig(getPrisma());
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-white">Compare Memberships</h1>
        <p className="text-sm text-white/70">
          Add two or more plans to compare. Picking one plan auto-loads its full section so you can quickly compare
          all tiers.
        </p>
        <div className="pt-1">
          <Link href="/pricing" className="text-sm font-medium text-otwGold hover:opacity-80">
            Back to pricing
          </Link>
        </div>
      </div>

      <MembershipCompareBuilder plans={comparePlans(config)} />
    </div>
  );
}
