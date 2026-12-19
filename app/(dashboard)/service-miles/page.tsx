import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { deliveryOperationsActive } from '@/lib/delivery-activation';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwButton from '@/components/ui/otw/OtwButton';
import { ServiceMilesCalculator } from '@/components/membership/ServiceMilesCalculator';

export const dynamic = 'force-dynamic';

export default async function ServiceMilesPage({ searchParams }: {
  searchParams: Promise<{ occurrence?: string }>;
}) {
  const { occurrence } = await searchParams;
  const visit = occurrence ? await (async () => {
    const user = await getCurrentUser();
    if (!user) redirect('/sign-in');
    const row = await getPrisma().recurringBookingOccurrence.findFirst({
      where: { id: occurrence, series: { userId: user.id, canceledAt: null } },
      include: { series: true },
    });
    if (!row) notFound();
    if (row.deliveryRequestId) redirect(`/requests/${row.deliveryRequestId}`);
    if (row.scheduledAt <= new Date() || !deliveryOperationsActive()) redirect('/requests/recurring');
    return {
      id: row.id, addresses: row.series.addresses, serviceType: row.series.serviceType,
      scheduledAt: row.scheduledAt.toISOString(),
      displayTime: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: row.series.timeZone })
        .format(row.scheduledAt) + ' (' + row.series.timeZone + ')',
    };
  })() : undefined;
  return (
    <OtwPageShell>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <OtwSectionHeader
          title="Member Request"
          subtitle="Quote and submit a member request."
        />
        <OtwButton href="/requests/recurring" variant="outline" size="sm">Recurring service</OtwButton>
        <OtwButton href="/service-miles/history" variant="outline" size="sm">
          View History
        </OtwButton>
      </div>
      <div className="mt-6">
        <ServiceMilesCalculator recurring={visit} />
      </div>
    </OtwPageShell>
  );
}
