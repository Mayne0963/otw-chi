import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwEmptyState from '@/components/ui/otw/OtwEmptyState';
import QueryPopupAlert from '@/components/ui/query-popup-alert';
import { adminRequestStatusOptions, canChangeAdminRequestDriver } from '@/lib/admin-request-lifecycle';
import { updateRequestAction } from '../../actions';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import Link from 'next/link';
import { headers } from 'next/headers';

async function getRequestData(id: string) {
  const prisma = getPrisma();
  const request = await prisma.deliveryRequest.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      notes: true,
      assignedDriverId: true,
      userId: true,
      paymentRequired: true,
      deliveryFeePaid: true,
      deliveryFeeCents: true,
      isScheduled: true,
      scheduledFor: true,
      scheduleWindowMinutes: true,
      dispatchAt: true,
      overageBillingMode: true,
      overageMiles: true,
      overageStatus: true,
      user: { select: { name: true, email: true } },
      assignedDriver: { select: { user: { select: { name: true, email: true } } } },
    },
  });

  const drivers = await prisma.driverProfile.findMany({
    include: { user: { select: { name: true, email: true } } }
  });

  return { request, drivers };
}

export default async function AdminRequestEditPage({
  params,
  searchParams
}: {
  params: { id: string };
  searchParams?: { id?: string | string[]; editError?: string | string[] };
}) {
  await requireRole(['ADMIN']);

  const resolvedParams = await Promise.resolve(params);
  const resolvedSearchParams = await Promise.resolve(searchParams);
  const editError =
    typeof resolvedSearchParams?.editError === 'string'
      ? resolvedSearchParams.editError
      : Array.isArray(resolvedSearchParams?.editError)
        ? resolvedSearchParams.editError[0]
        : null;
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
      const requestIndex = parts.indexOf('requests');
      derivedId = requestIndex >= 0 ? parts[requestIndex + 1] ?? '' : '';
    } catch {
      derivedId = '';
    }
  }

  const searchId =
    typeof resolvedSearchParams?.id === 'string'
      ? resolvedSearchParams.id
      : Array.isArray(resolvedSearchParams?.id)
        ? resolvedSearchParams.id[0]
        : '';

  const resolvedId = resolvedParams?.id || searchId || derivedId;

  if (!resolvedId) {
    return (
      <OtwPageShell>
        <OtwSectionHeader
          title="Edit Request"
          subtitle="Update assignment, status, and notes."
        />
        <OtwCard className="mt-4 p-6">
          <OtwEmptyState
            title="Request ID missing"
            subtitle="This request link is missing an identifier."
          />
        </OtwCard>
      </OtwPageShell>
    );
  }

  const { request, drivers } = await getRequestData(resolvedId);

  return (
    <OtwPageShell>
      <QueryPopupAlert message={editError} clearParam="editError" />
      <OtwSectionHeader
        title="Edit Request"
        subtitle="Update assignment, status, and notes."
      />

      <div className="mt-6 flex items-center gap-2">
        <Link
          href={`/admin/requests/${resolvedId}?id=${resolvedId}`}
          className="text-xs px-3 py-2 rounded bg-white/10 hover:bg-white/20 transition-colors"
        >
          Back to Details
        </Link>
        <Link
          href="/admin/requests"
          className="text-xs px-3 py-2 rounded bg-white/10 hover:bg-white/20 transition-colors"
        >
          Back to Requests
        </Link>
      </div>

      <OtwCard className="mt-4 p-6">
        {!request ? (
          <OtwEmptyState
            title="Request not found"
            subtitle="This delivery request could not be located."
          />
        ) : (
          <form action={updateRequestAction} className="space-y-5">
            <input type="hidden" name="id" value={request.id} />

            <div>
              <label className="text-xs text-white/60">Request</label>
              <div className="mt-2 text-sm text-white">
                {request.user.name || 'Guest'} ({request.user.email})
              </div>
              <div className="mt-1 text-xs text-white/60">
                {request.isScheduled && request.scheduledFor
                  ? `Scheduled for ${new Date(request.scheduledFor).toLocaleString()}`
                  : 'ASAP request'}
              </div>
              <div className="text-xs text-white/50">
                Dispatch at:{' '}
                {request.dispatchAt ? new Date(request.dispatchAt).toLocaleString() : 'Immediate'} | Window:{' '}
                {request.scheduleWindowMinutes} min
              </div>
            </div>

            <div>
              <label className="text-xs text-white/60">Status</label>
              <select
                name="status"
                defaultValue={request.status}
                className="mt-2 w-full rounded bg-otwBlack/40 border border-white/15 px-3 py-2 text-sm"
              >
                {adminRequestStatusOptions(request.status).map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-white/60">Assigned Driver</label>
              {!canChangeAdminRequestDriver(request.status) && (
                <input type="hidden" name="assignedDriverId" value={request.assignedDriverId ?? ''} />
              )}
              <select
                name="assignedDriverId"
                disabled={!canChangeAdminRequestDriver(request.status)}
                defaultValue={request.assignedDriverId ?? ''}
                className="mt-2 w-full rounded bg-otwBlack/40 border border-white/15 px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {drivers.map((driver) => (
                  <option key={driver.id} value={driver.id}>
                    {driver.user.name || 'Driver'} ({driver.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-white/60">Notes</label>
              <textarea
                name="notes"
                defaultValue={request.notes ?? ''}
                rows={4}
                className="mt-2 w-full rounded bg-otwBlack/40 border border-white/15 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="text-sm px-4 py-2 rounded bg-otwGold/20 hover:bg-otwGold/30 text-otwGold transition-colors"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </OtwCard>
    </OtwPageShell>
  );
}
