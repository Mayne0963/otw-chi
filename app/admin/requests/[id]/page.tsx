import { acknowledgementStatusLabel, getAdminBookingAcknowledgement } from '@/lib/admin-booking-acknowledgements';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwEmptyState from '@/components/ui/otw/OtwEmptyState';
import OtwButton from '@/components/ui/otw/OtwButton';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { getCurrentUser } from '@/lib/auth/roles';
import { serverFeatureFlags } from '@/lib/featureFlags';
import { purgeExpiredPickupPassForRequest } from '@/lib/pickup-pass';
import { cancelRequestAction } from '../actions';
import QueryPopupAlert from '@/components/ui/query-popup-alert';
import PickupVerificationPanel from '@/components/requests/PickupVerificationPanel';
import RequestChat from '@/components/messages/RequestChat';
import RequestRouteStopList from '@/components/requests/RequestRouteStopList';
import { formatDistanceToNow } from 'date-fns';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getRequestRouteStops } from '@/lib/request-stops';

async function getRequest(id: string) {
  const prisma = getPrisma();
  const request = await prisma.deliveryRequest.findUnique({
    where: { id },
    select: {
      id: true,
      createdAt: true,
      status: true,
      serviceType: true,
      serviceMilesFinal: true,
      quoteBreakdown: true,
      isScheduled: true,
      scheduledFor: true,
      scheduleWindowMinutes: true,
      dispatchAt: true,
      pickupAddress: true,
      dropoffAddress: true,
      deliveryFeeCents: true,
      deliveryFeePaid: true,
      couponCode: true,
      notes: true,
      assignedDriverId: true,
      orderReference: true,
      pickupInstructions: true,
      dropoffInstructions: true,
      pickupCodeType: true,
      pickupCodeText: true,
      pickupPassImageUrl: true,
      pickupPassMimeType: true,
      pickupPassUploadedAt: true,
      pickupPassExpiresAt: true,
      user: { select: { name: true, email: true } },
      assignedDriver: {
        select: {
          id: true,
          user: { select: { name: true, email: true } },
        },
      },
    },
  });

  if (request) {
    const purgedCount = await purgeExpiredPickupPassForRequest(prisma, request.id);
    if (purgedCount > 0) {
      request.pickupPassMimeType = null;
      request.pickupPassUploadedAt = null;
      request.pickupPassExpiresAt = null;
    }
  }

  return request;
}

export default async function AdminRequestDetailPage({
  params,
  searchParams
}: {
  params: { id: string };
  searchParams?: { id?: string; cancelError?: string };
}) {
  await requireRole(['ADMIN']);
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    redirect('/sign-in');
  }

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
      const requestIndex = parts.indexOf('requests');
      derivedId = requestIndex >= 0 ? parts[requestIndex + 1] ?? '' : '';
    } catch {
      derivedId = '';
    }
  }

  const resolvedId = resolvedParams?.id || resolvedSearchParams?.id || derivedId;

  if (!resolvedId) {
    return (
      <OtwPageShell>
        <OtwSectionHeader
          title="Request Details"
          subtitle="Review customer request, route, and assignment."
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

  const request = await getRequest(resolvedId) as any;
  const acknowledgement = request ? await getAdminBookingAcknowledgement(resolvedId) : null;
  const routeStops = request
    ? getRequestRouteStops(request.quoteBreakdown, {
        pickupAddress: request.pickupAddress,
        dropoffAddress: request.dropoffAddress,
      })
    : [];

  return (
    <OtwPageShell>
      <QueryPopupAlert message={resolvedSearchParams?.cancelError ?? null} clearParam="cancelError" />
      <OtwSectionHeader
        title="Request Details"
        subtitle="Review customer request, route, and assignment."
      />

      <div className="mt-6 flex items-center gap-2">
        <OtwButton
          as="a"
          href="/admin/requests"
          variant="ghost"
          className="text-xs px-3 py-2"
        >
          Back to Requests
        </OtwButton>
        {request && (
          <>
            <OtwButton
              as="a"
              href={`/admin/requests/${resolvedId}/edit?id=${resolvedId}`}
              variant="gold"
              className="text-xs px-3 py-2"
            >
              Edit Request
            </OtwButton>
            {!['CANCELED', 'DELIVERED'].includes(request.status) && (
              <form action={cancelRequestAction}>
                <input type="hidden" name="id" value={resolvedId} />
                <OtwButton 
                  variant="red" 
                  type="submit"
                  className="h-8 text-xs"
                >
                  Cancel Request
                </OtwButton>
              </form>
            )}
          </>
        )}
      </div>

      <OtwCard className="mt-4 p-6">
        {!request ? (
          <OtwEmptyState
            title="Request not found"
            subtitle="This delivery request could not be located."
          />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col gap-1">
              <div className="text-lg font-semibold text-white">Request {request.id}</div>
              <div className="text-xs text-white/50">
                Created {formatDistanceToNow(new Date(request.createdAt), { addSuffix: true })}
              </div>
            </div>

            <section aria-label="Booking acknowledgment" className="rounded-lg bg-white/5 p-4 text-sm">
              <h2 className="font-semibold text-white">Booking acknowledgment</h2>
              {acknowledgement?.available ? (
                acknowledgement.job ? (
                  <dl className="mt-2 space-y-1 text-white/80">
                    <div><dt className="inline">Status</dt> <dd className="inline">{acknowledgementStatusLabel(acknowledgement.job.status)}</dd></div>
                    <div><dt className="inline">Attempts</dt> <dd className="inline">{acknowledgement.job.attempts}</dd></div>
                    {acknowledgement.job.sentAt && (
                      <div><dt className="inline">Provider accepted</dt>{' '}
                        <dd className="inline">{formatDistanceToNow(acknowledgement.job.sentAt, { addSuffix: true })}</dd>
                      </div>
                    )}
                    {acknowledgement.job.providerMessageId && (
                      <div><dt className="inline">Provider reference</dt>{' '}
                        <dd className="inline break-all font-mono">{acknowledgement.job.providerMessageId}</dd>
                      </div>
                    )}
                    {acknowledgement.job.lastError && (
                      <div><dt className="inline">Last error code</dt>{' '}
                        <dd className="inline font-mono">{acknowledgement.job.lastError}</dd>
                      </div>
                    )}
                  </dl>
                ) : <p className="mt-2">No acknowledgment job was recorded.</p>
              ) : <p className="mt-2">Acknowledgment status is temporarily unavailable.</p>}
              {acknowledgement?.available && acknowledgement.job?.status === 'REVIEW' && (
                <p className="mt-2">Verify the provider outcome before sending another message.</p>
              )}
            </section>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Status</div>
                <div className="text-sm text-white">{request.status}</div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Service Type</div>
                <div className="text-sm text-white">{request.serviceType}</div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Miles Estimate</div>
                <div className="text-sm text-white">
                  {typeof request.serviceMilesFinal === 'number'
                    ? `${request.serviceMilesFinal.toFixed(1)} mi`
                    : 'Not set'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Scheduling</div>
                <div className="text-sm text-white">
                  {request.isScheduled && request.scheduledFor ? 'Scheduled' : 'ASAP'}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Scheduled For</div>
                <div className="text-sm text-white">
                  {request.scheduledFor ? new Date(request.scheduledFor).toLocaleString() : 'ASAP'}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Dispatch At</div>
                <div className="text-sm text-white">
                  {request.dispatchAt ? new Date(request.dispatchAt).toLocaleString() : 'Immediate'}
                </div>
                <div className="text-[11px] text-white/50">
                  Window: {request.scheduleWindowMinutes} min
                </div>
              </div>
            </div>

            <RequestRouteStopList stops={routeStops} className="bg-white/5" />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Customer</div>
                <div className="mt-2 text-sm text-white">
                  {request.user.name || 'Guest'}
                </div>
                <div className="text-xs text-white/50">{request.user.email}</div>
              </div>
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Driver</div>
                {request.assignedDriver ? (
                  <div className="mt-2 text-sm text-white">
                    {request.assignedDriver.user.name}
                    <div className="text-xs text-white/50">
                      {request.assignedDriver.user.email}
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-sm text-white/60">Unassigned</div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Estimated Cost</div>
                <div className="mt-2 text-sm text-white">
                  {typeof request.deliveryFeeCents === 'number'
                    ? `$${(request.deliveryFeeCents / 100).toFixed(2)}`
                    : 'Not set'}
                </div>
              </div>
            </div>

            {/* Payment Details for DeliveryRequest */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Payment Status</div>
                <div className="mt-2 text-sm">
                  {request.deliveryFeePaid ? (
                    <span className="text-green-400 font-medium">Paid</span>
                  ) : (
                    <span className="text-yellow-400 font-medium">Unpaid</span>
                  )}
                </div>
              </div>
               <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Coupon</div>
                <div className="mt-2 text-sm text-white">
                  {request.couponCode || 'None'}
                </div>
              </div>
            </div>

            {request.notes && (
              <div className="p-4 rounded-lg bg-white/5">
                <div className="text-xs text-white/50">Notes</div>
                <div className="mt-2 text-sm text-white/80">{request.notes}</div>
              </div>
            )}

            <PickupVerificationPanel
              requestId={request.id}
              canEdit={false}
              pickupPassFeatureEnabled={serverFeatureFlags.pickupPass}
              initialOrderReference={request.orderReference}
              initialPickupInstructions={request.pickupInstructions}
              initialDropoffInstructions={request.dropoffInstructions}
              initialPickupCodeType={request.pickupCodeType}
              initialPickupCodeText={request.pickupCodeText}
              initialPickupPassUploadedAt={request.pickupPassUploadedAt?.toISOString() ?? null}
              initialPickupPassExpiresAt={request.pickupPassExpiresAt?.toISOString() ?? null}
              initialPickupPassExpired={
                request.pickupPassExpiresAt ? request.pickupPassExpiresAt <= new Date() : false
              }
              initialHasPickupPass={Boolean(request.pickupPassImageUrl || request.pickupPassMimeType)}
            />

            {serverFeatureFlags.chat && request.assignedDriverId && (
              <RequestChat
                requestId={request.id}
                currentUserId={currentUser.id}
                currentUserRole={currentUser.role}
                readOnly
              />
            )}
          </div>
        )}
      </OtwCard>
    </OtwPageShell>
  );
}
