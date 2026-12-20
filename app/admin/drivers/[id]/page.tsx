import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwEmptyState from '@/components/ui/otw/OtwEmptyState';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { DeliveryRequestStatus } from '@prisma/client';
import { formatDistanceToNow } from 'date-fns';
import Link from 'next/link';
import { headers } from 'next/headers';

async function getDriver(id: string) {
  const prisma = getPrisma();
  const driver = await prisma.driverProfile.findUnique({
    where: { id },
    include: {
      user: true,
      zone: { select: { name: true } },
      telemetry: {
        orderBy: { recordedAt: 'desc' },
        take: 1
      },
      locationPings: {
        orderBy: { createdAt: 'desc' },
        take: 1
      },
      locations: {
        orderBy: { timestamp: 'desc' },
        take: 1
      },
      assignedDeliveryRequests: {
        where: { status: 'DELIVERED' }
      }
    }
  }) as any;

  if (!driver) return null;

  const earnings = await prisma.driverEarnings.findMany({
    where: { driverId: driver.userId },
    select: { amount: true, status: true }
  });

  const totalEarnings = earnings.reduce((sum, entry) => sum + entry.amount, 0);
  const pendingEarnings = earnings
    .filter((entry) => entry.status === 'pending')
    .reduce((sum, entry) => sum + entry.amount, 0);

  return { driver, totalEarnings, pendingEarnings };
}

export default async function AdminDriverDetailPage({
  params,
  searchParams
}: {
  params: { id: string };
  searchParams?: { id?: string };
}) {
  await requireRole(['ADMIN']);

  const resolvedParams = await Promise.resolve(params);
  const resolvedSearchParams = await Promise.resolve(searchParams);
  const headerList = await headers();
  const rawUrl =
    headerList.get('x-forwarded-path') ||
    headerList.get('x-forwarded-uri') ||
    headerList.get('x-original-url') ||
    headerList.get('next-url') ||
    headerList.get('x-nextjs-invoke-path') ||
    headerList.get('x-invoke-path') ||
    headerList.get('x-url') ||
    headerList.get('referer') ||
    '';
  let derivedId = '';

  if (rawUrl) {
    try {
      const path = rawUrl.startsWith('http')
        ? new URL(rawUrl).pathname
        : rawUrl.split('?')[0] ?? '';
      const parts = path.split('/').filter(Boolean);
      const driverIndex = parts.indexOf('drivers');
      derivedId = driverIndex >= 0 ? parts[driverIndex + 1] ?? '' : '';
    } catch {
      derivedId = '';
    }
  }

  const resolvedId = resolvedParams?.id || resolvedSearchParams?.id || derivedId;

  if (!resolvedId) {
    return (
      <OtwPageShell>
        <OtwSectionHeader
          title="Driver Details"
          subtitle="Review driver profile, status, and performance."
        />
        <OtwCard className="mt-4 p-6">
          <OtwEmptyState
            title="Driver ID missing"
            subtitle="This driver link is missing an identifier."
          />
        </OtwCard>
      </OtwPageShell>
    );
  }

  const data = await getDriver(resolvedId);

  return (
    <OtwPageShell>
      <OtwSectionHeader
        title="Driver Details"
        subtitle="Review driver profile, status, and performance."
      />

      <div className="mt-6 flex items-center gap-2">
        <Link
          href="/admin/drivers"
          className="text-xs px-3 py-2 rounded bg-white/10 hover:bg-white/20 transition-colors"
        >
          Back to Drivers
        </Link>
        {data?.driver && (
          <Link
            href={`/admin/drivers/${resolvedId}/compliance`}
            className="text-xs px-3 py-2 rounded bg-white/10 hover:bg-white/20 transition-colors"
          >
            Manage Compliance
          </Link>
        )}
        {data?.driver && (
          <Link
            href={`/admin/drivers/${resolvedId}/availability`}
            className="text-xs px-3 py-2 rounded bg-white/10 hover:bg-white/20 transition-colors"
          >
            Manage Availability
          </Link>
        )}
        {data?.driver && (
          <Link
            href={`/admin/drivers/${resolvedId}/edit?id=${resolvedId}`}
            className="text-xs px-3 py-2 rounded bg-otwGold/20 hover:bg-otwGold/30 text-otwGold transition-colors"
          >
            Edit Driver
          </Link>
        )}
      </div>

      <OtwCard className="mt-4 p-6">
        {!data ? (
          <OtwEmptyState
            title="Driver not found"
            subtitle="This driver profile could not be located."
          />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col gap-1">
              <div className="text-xl font-semibold text-white">
                {data.driver.user.name || 'Unknown Driver'}
              </div>
              <div className="text-sm text-white/60">{data.driver.user.email}</div>
              <div className="text-xs text-white/40">ID: {data.driver.id}</div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Status</div>
                <div className="text-sm font-medium text-white">{data.driver.status}</div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Zone</div>
                <div className="text-sm text-white">
                  {data.driver.zone?.name || 'Unassigned'}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Completed Requests</div>
                <div className="text-sm text-white">{data.driver.assignedDeliveryRequests.length}</div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Rating</div>
                <div className="text-sm text-white">
                  {data.driver.rating && data.driver.rating > 0
                    ? data.driver.rating.toFixed(1)
                    : 'No ratings'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Earnings</div>
                <div className="mt-2 text-sm text-white">
                  Total: ${(data.totalEarnings / 100).toFixed(2)}
                </div>
                {data.pendingEarnings > 0 && (
                  <div className="text-xs text-yellow-400 mt-1">
                    Pending: ${(data.pendingEarnings / 100).toFixed(2)}
                  </div>
                )}
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Last Location</div>
                {(() => {
                  const telemetry = data.driver.telemetry?.[0] ?? null;
                  const ping = data.driver.locationPings?.[0] ?? null;
                  const legacyLocation = data.driver.locations?.[0] ?? null;
                  const lastLocation = telemetry
                    ? { lat: telemetry.lat, lng: telemetry.lng, at: telemetry.recordedAt }
                    : ping
                      ? { lat: ping.lat, lng: ping.lng, at: ping.createdAt }
                      : legacyLocation
                        ? { lat: legacyLocation.lat, lng: legacyLocation.lng, at: legacyLocation.timestamp }
                        : null;

                  if (!lastLocation) {
                    return <div className="mt-2 text-sm text-white/60">No location data</div>;
                  }

                  return (
                  <div className="mt-2 text-sm text-white">
                    {lastLocation.lat.toFixed(4)}, {lastLocation.lng.toFixed(4)}
                    <div className="text-xs text-white/50 mt-1">
                      {formatDistanceToNow(new Date(lastLocation.at), { addSuffix: true })}
                    </div>
                  </div>
                  );
                })()}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-white/5">
              <div className="text-xs text-white/50">Joined</div>
              <div className="mt-2 text-sm text-white">
                {formatDistanceToNow(new Date(data.driver.user.createdAt), { addSuffix: true })}
              </div>
            </div>
          </div>
        )}
      </OtwCard>
    </OtwPageShell>
  );
}
