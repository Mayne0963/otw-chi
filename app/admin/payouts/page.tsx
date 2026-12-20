import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwEmptyState from '@/components/ui/otw/OtwEmptyState';
import OtwButton from '@/components/ui/otw/OtwButton';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { settleDriverPayout } from '@/lib/driver-payout';
import {
  reconcileDriverStripeTransfer, startDriverStripeTransfer, stripeDriverTransfersActive,
} from '@/lib/driver-stripe-transfer';
import { Suspense } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

const payoutNotices = {
  disabled: 'Stripe driver transfers are disabled.',
  unavailable: 'This payout could not be changed. Review its current status and reserved balance.',
  unverified_account: 'The driver’s connected account could not be verified.',
  needs_reconciliation: 'The payout is still reserved. Check Stripe for the transfer before making another payment.',
  paid: 'The payout was recorded as paid.',
  failed: 'The manual payout reservation was released.',
} as const;

function showPayoutNotice(result: keyof typeof payoutNotices): never {
  redirect(`/admin/payouts?${new URLSearchParams({ payoutNotice: result })}`);
}

async function updatePayoutStatusAction(formData: FormData) {
  'use server';
  await requireRole(['ADMIN']);
  const payoutId = String(formData.get('payoutId') ?? '');
  const status = String(formData.get('status') ?? '');
  if (!payoutId || (status !== 'paid' && status !== 'failed')) return;

  const payout = await getPrisma().driverPayout.findUnique({
    where: { id: payoutId }, select: { driverId: true },
  });
  const updated = payout && await settleDriverPayout(payoutId, payout.driverId, 'manual', status);

  revalidatePath('/driver/earnings');
  revalidatePath('/admin/payouts');
  showPayoutNotice(updated ? status : 'unavailable');
}

async function triggerStripePayoutAction(formData: FormData) {
  'use server';
  await requireRole(['ADMIN']);
  const payoutId = String(formData.get('payoutId') ?? '').trim();
  const result = payoutId ? await startDriverStripeTransfer(payoutId) : 'unavailable';
  revalidatePath('/driver/earnings');
  revalidatePath('/admin/payouts');
  showPayoutNotice(result);
}

async function reconcileStripePayoutAction(formData: FormData) {
  'use server';
  await requireRole(['ADMIN']);
  const payoutId = String(formData.get('payoutId') ?? '').trim();
  const result = payoutId ? await reconcileDriverStripeTransfer(payoutId) : 'unavailable';
  revalidatePath('/driver/earnings');
  revalidatePath('/admin/payouts');
  showPayoutNotice(result);
}

// Loading component for better UX
function AdminPayoutsLoading() {
  return (
    <OtwCard className="mt-3">
      <div className="animate-pulse">
        <div className="h-4 bg-white/10 rounded w-1/4 mb-4"></div>
        <div className="space-y-3">
          {[1,2,3,4,5].map(i => (
            <div key={i} className="h-16 bg-white/5 rounded"></div>
          ))}
        </div>
      </div>
    </OtwCard>
  );
}

async function getPayoutsData() {
  const prisma = getPrisma();
  
  try {
    const supportTickets = await prisma.supportTicket.findMany({
      where: { 
        subject: { contains: 'payout', mode: 'insensitive' }
      },
      include: {
        user: { select: { id: true, name: true, email: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 100
    });

    const payoutRequests = await prisma.driverPayout.findMany({
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const pendingPayoutRequests = payoutRequests
      .filter((payout) => payout.status === 'processing')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    const completedPayoutRequests = payoutRequests
      .filter((payout) => payout.status !== 'processing')
      .slice(0, 30);

    const pendingPayouts = pendingPayoutRequests.map((p) => ({
      payoutId: p.id,
      payoutMethod: p.payoutMethod,
      driverId: p.driverId,
      amount: p.totalCents,
      tipCents: 0,
      count: 1,
      createdAt: p.createdAt,
      driver: p.user,
    }));

    const totalPending = pendingPayouts.reduce((acc, p) => acc + p.amount, 0);
    const totalPendingTips = pendingPayouts.reduce((acc, p) => acc + p.tipCents, 0);
    const totalPendingCount = pendingPayouts.reduce((acc, p) => acc + p.count, 0);

    return {
      supportTickets,
      totalPending,
      totalPendingTips,
      totalPendingCount,
      pendingPayouts,
      completedPayoutRequests,
    };
  } catch (error) {
    console.error('[AdminPayouts] Failed to fetch payouts:', error);
    throw error;
  }
}

type PayoutsData = Awaited<ReturnType<typeof getPayoutsData>>;
type SupportTicketRow = PayoutsData['supportTickets'][number];
type PendingPayoutRow = PayoutsData['pendingPayouts'][number];
type CompletedPayoutRow = PayoutsData['completedPayoutRequests'][number];

async function PayoutsList() {
  let supportTickets: SupportTicketRow[] = [];
  let pendingPayouts: PendingPayoutRow[] = [];
  let completedPayoutRequests: CompletedPayoutRow[] = [];
  let totalPending = 0;
  let totalPendingTips = 0;
  let totalPendingCount = 0;
  let error: unknown = null;

  try {
    const data = await getPayoutsData();
    supportTickets = data.supportTickets;
    pendingPayouts = data.pendingPayouts;
    completedPayoutRequests = data.completedPayoutRequests;
    totalPending = data.totalPending;
    totalPendingTips = data.totalPendingTips;
    totalPendingCount = data.totalPendingCount;
  } catch (err) {
    error = err;
  }

  if (error) {
    return <PayoutsErrorState error={error} />;
  }

  if (supportTickets.length === 0 && totalPendingCount === 0 && completedPayoutRequests.length === 0) {
    return <EmptyPayoutsState totalPending={totalPending} totalPendingTips={totalPendingTips} totalPendingCount={totalPendingCount} />;
  }

  return (
    <PayoutsContent
      supportTickets={supportTickets}
      pendingPayouts={pendingPayouts}
      completedPayoutRequests={completedPayoutRequests}
      totalPending={totalPending}
      totalPendingTips={totalPendingTips}
      totalPendingCount={totalPendingCount}
    />
  );
}

function EmptyPayoutsState({ totalPending, totalPendingTips, totalPendingCount }: { totalPending: number; totalPendingTips: number; totalPendingCount: number }) {
  return (
    <>
      <OtwCard className="mt-3 p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-yellow-400">${(totalPending / 100).toFixed(2)}</div>
            <div className="text-xs text-white/60">Total Pending</div>
          </div>
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-otwGold">${(totalPendingTips / 100).toFixed(2)}</div>
            <div className="text-xs text-white/60">Tips Pending</div>
          </div>
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-white">{totalPendingCount}</div>
            <div className="text-xs text-white/60">Pending Requests</div>
          </div>
        </div>
      </OtwCard>
      
      <OtwCard className="mt-3 p-8 text-center">
        <OtwEmptyState 
          title="No payout requests" 
          subtitle="Driver payout requests will appear here when submitted." 
        />
      </OtwCard>
    </>
  );
}

function PayoutsContent({
  supportTickets,
  pendingPayouts,
  completedPayoutRequests,
  totalPending,
  totalPendingTips,
  totalPendingCount,
}: {
  supportTickets: SupportTicketRow[];
  pendingPayouts: PendingPayoutRow[];
  completedPayoutRequests: CompletedPayoutRow[];
  totalPending: number;
  totalPendingTips: number;
  totalPendingCount: number;
}) {
  return (
    <>
      <OtwCard className="mt-3 p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-yellow-400">${(totalPending / 100).toFixed(2)}</div>
            <div className="text-xs text-white/60">Total Pending</div>
          </div>
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-otwGold">${(totalPendingTips / 100).toFixed(2)}</div>
            <div className="text-xs text-white/60">Tips Pending</div>
          </div>
          <div className="p-4 bg-white/5 rounded-lg">
            <div className="text-2xl font-bold text-white">{totalPendingCount}</div>
            <div className="text-xs text-white/60">Pending Requests</div>
          </div>
        </div>
      </OtwCard>

      {pendingPayouts.length > 0 && (
        <OtwCard className="mt-6">
          <div className="p-4 border-b border-white/10">
             <h3 className="text-lg font-semibold text-white">Pending Payouts</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="opacity-60 border-b border-white/10">
                <tr>
                  <th className="text-left px-4 py-3">Driver</th>
                  <th className="text-left px-4 py-3">Pending Amount</th>
                  <th className="text-left px-4 py-3">Requested</th>
                  <th className="text-left px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingPayouts.map((p) => (
                  <tr key={p.payoutId} className="border-b border-white/5 hover:bg-white/5 transition-colors">
                    <td className="px-4 py-3">
                      <div>
                        <div className="font-medium">{p.driver?.name || 'Unknown Driver'}</div>
                        <div className="text-xs text-white/50">{p.driver?.email}</div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium text-otwGold">
                      ${(p.amount / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-white/70 text-xs">
                      {formatDistanceToNow(new Date(p.createdAt), { addSuffix: true })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        {p.payoutMethod === 'stripe' ? (
                          <form action={reconcileStripePayoutAction}>
                            <input type="hidden" name="payoutId" value={p.payoutId} />
                            <p className="text-xs">Reserved for Stripe reconciliation</p>
                            <OtwButton type="submit" className="h-8 text-xs">Check Stripe transfer</OtwButton>
                          </form>
                        ) : (
                          <>
                            {stripeDriverTransfersActive() && <form action={triggerStripePayoutAction} className="flex-1">
                              <input type="hidden" name="payoutId" value={p.payoutId} />
                              <OtwButton type="submit" className="bg-blue-600 hover:bg-blue-700 text-white h-8 text-xs w-full">
                                Pay via Stripe
                              </OtwButton>
                            </form>}
                            <form action={updatePayoutStatusAction} className="flex-1">
                              <input type="hidden" name="payoutId" value={p.payoutId} />
                              <input type="hidden" name="status" value="paid" />
                              <OtwButton type="submit" className="bg-green-600 hover:bg-green-700 text-white h-8 text-xs w-full">
                                Mark Paid
                              </OtwButton>
                            </form>
                            <form action={updatePayoutStatusAction} className="flex-1">
                              <input type="hidden" name="payoutId" value={p.payoutId} />
                              <input type="hidden" name="status" value="failed" />
                              <OtwButton type="submit" className="bg-red-600 hover:bg-red-700 text-white h-8 text-xs w-full">
                                Mark Failed
                              </OtwButton>
                            </form>
                          </>
                        )}

                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </OtwCard>
      )}

      {completedPayoutRequests.length > 0 && (
        <OtwCard className="mt-6">
          <div className="p-4 border-b border-white/10">
            <h3 className="text-lg font-semibold text-white">Recent Payout Updates</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="opacity-60 border-b border-white/10">
                <tr>
                  <th className="text-left px-4 py-3">Driver</th>
                  <th className="text-left px-4 py-3">Amount</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Updated</th>
                </tr>
              </thead>
              <tbody>
                {completedPayoutRequests.map((payout) => (
                  <tr key={payout.id} className="border-b border-white/5">
                    <td className="px-4 py-3">
                      <div className="font-medium">{payout.user?.name || 'Unknown Driver'}</div>
                      <div className="text-xs text-white/50">{payout.user?.email}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-otwGold">
                      ${(payout.totalCents / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium border ${
                          payout.status === 'paid'
                            ? 'bg-green-500/20 text-green-400 border-green-500/30'
                            : 'bg-red-500/20 text-red-400 border-red-500/30'
                        }`}
                      >
                        {payout.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-white/70 text-xs">
                      {formatDistanceToNow(new Date(payout.createdAt), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </OtwCard>
      )}

      <div className="mt-6 mb-2 px-1">
        <h3 className="text-lg font-semibold text-white">Payout Support Tickets</h3>
      </div>
      <OtwCard className="mt-3">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="opacity-60 border-b border-white/10">
              <tr>
                <th className="text-left px-4 py-3">Created</th>
                <th className="text-left px-4 py-3">Driver</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Subject</th>
                <th className="text-left px-4 py-3">Message</th>
                <th className="text-left px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {supportTickets.map((payout) => (
                <tr key={payout.id} className="border-b border-white/5 hover:bg-white/5 transition-colors">
                  <td className="px-4 py-3 text-white/60 text-xs">
                    {formatDistanceToNow(new Date(payout.createdAt), { addSuffix: true })}
                  </td>
                  <td className="px-4 py-3">
                    <div>
                      <div className="font-medium">{payout.user?.name || 'Unknown Driver'}</div>
                      <div className="text-xs text-white/50">{payout.user?.email}</div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                      payout.status === 'OPEN'
                        ? 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30'
                        : payout.status === 'RESOLVED'
                        ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                        : 'bg-gray-500/20 text-gray-400 border border-gray-500/30'
                    }`}>
                      {payout.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-medium text-sm">{payout.subject}</td>
                  <td className="px-4 py-3 text-white/70 text-sm max-w-xs truncate" title={payout.message || ''}>
                    {payout.message || 'No message provided'}
                  </td>
                  <td className="px-4 py-3">
                    {payout.status !== 'RESOLVED' && (
                      <form action={resolvePayoutAction}>
                        <input type="hidden" name="id" value={payout.id} />
                        <OtwButton 
                          type="submit"
                          variant="ghost"
                          className="text-xs px-2 py-1 h-auto bg-green-500/20 hover:bg-green-500/30 text-green-400 border border-green-500/30"
                        >
                          Mark Resolved
                        </OtwButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </OtwCard>
    </>
  );
}

function PayoutsErrorState({ error }: { error: unknown }) {
  return (
    <OtwCard className="mt-3 p-8 text-center border-red-500/30 bg-red-500/10">
      <div className="text-red-400">Failed to load payout requests</div>
      <div className="text-xs text-white/40 mt-2">
        {error instanceof Error ? error.message : 'Unknown error occurred'}
      </div>
      <OtwButton 
        as="a"
        href="/admin/payouts"
        variant="outline"
        className="mt-4 h-8 text-xs"
      >
        Retry
      </OtwButton>
    </OtwCard>
  );
}

export async function resolvePayoutAction(formData: FormData) {
  'use server';
  await requireRole(['ADMIN']);
  const id = String(formData.get('id') ?? '');
  
  if (!id) {
    console.warn('[resolvePayoutAction] Missing payout ID');
    return;
  }
  
  try {
    const prisma = getPrisma();
    
    // Update the support ticket status
    await prisma.supportTicket.update({
      where: { id },
      data: { 
        status: 'RESOLVED',
        message: (await prisma.supportTicket.findUnique({
          where: { id },
          select: { message: true }
        }))?.message + '\n\n[RESOLVED BY ADMIN]'
      },
    });
    
    console.warn('[resolvePayoutAction] Successfully resolved payout:', id);
    revalidatePath('/admin/payouts');
    
  } catch (error) {
    console.error('[resolvePayoutAction] Failed to resolve payout:', error);
    throw error; // Re-throw to trigger error boundary
  }
}

export default async function AdminPayoutsPage({
  searchParams,
}: { searchParams?: Promise<{ payoutNotice?: string }> }) {
  await requireRole(['ADMIN']);
  const key = (await searchParams)?.payoutNotice;
  const notice = key && Object.hasOwn(payoutNotices, key) ? payoutNotices[key as keyof typeof payoutNotices] : null;

  return (
    <OtwPageShell>
      <OtwSectionHeader 
        title="Driver Payout Management" 
        subtitle="Review and process driver payout requests and earnings." 
      />
      
      {notice && <p className="mt-4 text-sm" role="status">{notice}</p>}

      <div className="mt-6">
        <Suspense fallback={<AdminPayoutsLoading />}>
          <PayoutsList />
        </Suspense>
      </div>
    </OtwPageShell>
  );
}
