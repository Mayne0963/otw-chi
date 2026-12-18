'use client';

import { useMemo, useState } from 'react';
import OtwButton from '@/components/ui/otw/OtwButton';

type DisputeRow = {
  id: string;
  deliveryRequestId: string;
  createdAt: string;
  updatedAt: string;
  orderTotal: string | null;
  customerConfirmed: boolean;
  confirmedAt: string | null;
  disputeStatus: string;
  disputeNotes: string | null;
  evidenceUrls: string[];
  requestLocked: boolean;
  requestStatus: string;
  disputedItems: Array<{ itemKey?: string; name?: string; qtyDisputed?: number; reason?: string; details?: string }>;
  resolutionNotes: string | null;
  refundAmount: string | null;
  refundSubmission: { stripeRefundId: string | null } | null;
};

type Props = {
  disputes: DisputeRow[];
  refundSubmissionEnabled: boolean;
};

type Resolution = 'APPROVED' | 'DENIED' | 'NEEDS_INFO';

function statusTone(status: string): string {
  if (status === 'RESOLVED_APPROVED') return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30';
  if (status === 'RESOLVED_DENIED') return 'bg-rose-500/15 text-rose-300 border-rose-400/30';
  if (status === 'NEEDS_INFO') return 'bg-amber-500/15 text-amber-300 border-amber-400/30';
  return 'bg-blue-500/15 text-blue-300 border-blue-400/30';
}

function formatCreatedAt(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Indiana/Indianapolis',
  }).format(parsed);
}

function extractEvidenceLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const raw = parsed.pathname.split('/').pop();
    if (!raw) return url;
    const decoded = decodeURIComponent(raw);
    return decoded.length > 48 ? `${decoded.slice(0, 45)}...` : decoded;
  } catch {
    return url.length > 48 ? `${url.slice(0, 45)}...` : url;
  }
}

function isPositiveAmount(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return false;
  const amount = Number(normalized);
  return /^\d{1,10}(\.\d{1,2})?$/.test(normalized) && amount > 0;
}

export default function DisputeResolutionTable({ disputes, refundSubmissionEnabled }: Props) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [refundById, setRefundById] = useState<Record<string, string>>({});
  const [statusById, setStatusById] = useState<Record<string, string>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  const ordered = useMemo(
    () =>
      [...disputes].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    [disputes]
  );

  const query = searchQuery.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!query) return ordered;
    return ordered.filter((dispute) => {
      const haystack = [
        dispute.id,
        dispute.deliveryRequestId,
        dispute.disputeNotes ?? '',
        dispute.disputeStatus,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [ordered, query]);

  const resolveDispute = async (dispute: DisputeRow, resolution: Resolution) => {
    const notes = (notesById[dispute.id] ?? dispute.resolutionNotes ?? '').trim();
    const refundAmount = (refundById[dispute.id] ?? dispute.refundAmount ?? '').trim();

    if (resolution === 'NEEDS_INFO' && !notes) {
      setErrorById((prev) => ({
        ...prev,
        [dispute.id]: 'Add notes describing what information the customer needs to provide.',
      }));
      return;
    }

    if (resolution === 'APPROVED' && !isPositiveAmount(refundAmount)) {
      setErrorById((prev) => ({
        ...prev,
        [dispute.id]: 'Enter a valid refund amount before approving.',
      }));
      return;
    }

    if (resolution !== 'NEEDS_INFO') {
      const confirmed = window.confirm(
        resolution === 'APPROVED'
          ? `Record a refund approval for $${Number(refundAmount).toFixed(2)}? Funds are issued separately.`
          : 'Deny this dispute?'
      );
      if (!confirmed) return;
    }

    setPendingId(dispute.id);
    setErrorById((prev) => ({ ...prev, [dispute.id]: '' }));
    setStatusById((prev) => ({ ...prev, [dispute.id]: '' }));

    try {
      const payload: { resolution: Resolution; expectedUpdatedAt: string; notes?: string; refundAmount?: string } = {
        resolution, expectedUpdatedAt: dispute.updatedAt,
      };
      if (notes) payload.notes = notes;
      if (resolution === 'APPROVED') payload.refundAmount = refundAmount;

      const response = await fetch(`/api/admin/disputes/${dispute.id}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await response.json().catch(() => null)) as
        | { ok?: boolean; disputeStatus?: string; error?: string }
        | null;
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || 'Failed to resolve dispute');
      }

      setStatusById((prev) => ({
        ...prev,
        [dispute.id]: `Updated: ${data.disputeStatus ?? resolution}`,
      }));
      window.location.reload();
    } catch (error) {
      setErrorById((prev) => ({
        ...prev,
        [dispute.id]: error instanceof Error ? error.message : 'Failed to resolve dispute',
      }));
    } finally {
      setPendingId(null);
    }
  };

  const refundAction = async (dispute: DisputeRow, action: 'submit' | 'reconcile') => {
    if (action === 'submit' && !window.confirm(`Submit the approved $${dispute.refundAmount} card refund to Stripe?`)) return;

    setPendingId(dispute.id);
    setErrorById((prev) => ({ ...prev, [dispute.id]: '' }));
    setStatusById((prev) => ({ ...prev, [dispute.id]: '' }));
    try {
      const response = await fetch(`/api/admin/disputes/${dispute.id}/refund`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const result = await response.json();
      const messages: Record<string, string> = {
        disabled: 'Card refund submission is disabled.',
        unavailable: 'A current audited approval or refund submission is required.',
        unverified_payment: 'A matching refundable Stripe card payment could not be verified.',
        existing_refund: 'This charge already has refund activity. Reconcile it in Stripe.',
        needs_reconciliation: 'The result needs reconciliation. Check Stripe before taking further action.',
        provider_recorded: `Stripe refund status ${result.providerStatus ?? 'unavailable'}.`,
      };
      const message = messages[result.outcome] ?? 'The refund request could not be processed.';
      (response.ok ? setStatusById : setErrorById)((prev) => ({ ...prev, [dispute.id]: message }));
    } catch {
      setErrorById((prev) => ({ ...prev, [dispute.id]: 'The result is unavailable. Check Stripe before taking further action.' }));
    } finally {
      setPendingId(null);
    }
  };

  if (ordered.length === 0) {
    return <div className="text-sm text-white/60">No disputes found.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-white/10 bg-white/5 p-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by request ID, confirmation ID, notes, or status"
            className="w-full rounded border border-white/20 bg-black/30 px-3 py-2 text-sm text-white md:max-w-xl"
          />
          <div className="text-xs text-white/60">
            Showing {filtered.length} of {ordered.length}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/60">
          No disputes match your search.
        </div>
      ) : null}

      {filtered.map((dispute) => {
        const notesValue = notesById[dispute.id] ?? dispute.resolutionNotes ?? '';
        const refundValue = refundById[dispute.id] ?? dispute.refundAmount ?? '';
        const isPending = pendingId === dispute.id;
        const canReview = dispute.disputeStatus === 'OPEN' || dispute.disputeStatus === 'NEEDS_INFO';
        const canApprove = dispute.orderTotal !== null && isPositiveAmount(refundValue)
          && Number(refundValue) <= Number(dispute.orderTotal);

        return (
          <div key={dispute.id} className="rounded-xl border border-white/10 bg-white/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">Confirmation {dispute.id}</div>
                <div className="mt-1 text-xs text-white/60">
                  Request {dispute.deliveryRequestId} • Created {formatCreatedAt(dispute.createdAt)}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone(dispute.disputeStatus)}`}>
                    {dispute.disputeStatus}
                  </span>
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${dispute.requestLocked ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300' : 'border-amber-400/30 bg-amber-500/15 text-amber-300'}`}>
                    {dispute.requestLocked ? 'LOCKED' : 'UNLOCKED'}
                  </span>
                  <span className="rounded-full border border-white/20 bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-white/70">
                    Request {dispute.requestStatus}
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <div className="text-xs text-white/60">
                  Confirmed: {dispute.customerConfirmed ? (dispute.confirmedAt ?? 'yes') : 'no'}
                </div>
                <OtwButton as="a" href={`/admin/requests/${dispute.deliveryRequestId}`} variant="outline" size="sm">
                  Open Request
                </OtwButton>
              </div>
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                <div className="text-xs uppercase tracking-wide text-white/60">Disputed Items</div>
                {dispute.disputedItems.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-sm text-white/80">
                    {dispute.disputedItems.map((item, index) => (
                      <li key={`${dispute.id}-${index}`}>
                        {item.name || item.itemKey || 'Item'} • qty {item.qtyDisputed ?? 1} • {item.reason || 'UNKNOWN'}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="mt-2 text-sm text-white/60">
                    General dispute (no specific item selected).
                  </div>
                )}
                {dispute.disputeNotes && (
                  <div className="mt-2 text-xs text-white/70">Notes: {dispute.disputeNotes}</div>
                )}
              </div>

              <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                <div className="text-xs uppercase tracking-wide text-white/60">Evidence</div>
                {dispute.evidenceUrls.length > 0 ? (
                  <div className="mt-2 space-y-1 text-xs">
                    {dispute.evidenceUrls.map((url, index) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate text-otwGold underline"
                      >
                        Evidence {index + 1}: {extractEvidenceLabel(url)}
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="mt-2 text-sm text-white/60">No evidence attached.</div>
                )}
                {!dispute.requestLocked ? (
                  <div className="mt-2 text-xs text-amber-300">
                    Request is unlocked. Verify receipt/confirmation details from request page before approving.
                  </div>
                ) : null}
              </div>
            </div>

            {canReview ? (
              <>
                <p className="mt-3 text-sm text-white/70">
                  {dispute.orderTotal === null
                    ? 'The recorded order total is unavailable.'
                    : `Recorded order total $${dispute.orderTotal}`}
                </p>
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  <textarea
                    value={notesValue}
                    onChange={(event) =>
                      setNotesById((prev) => ({ ...prev, [dispute.id]: event.target.value }))
                    }
                    placeholder="Resolution notes (required for Request More Info)"
                    className="min-h-[70px] rounded border border-white/20 bg-black/30 px-2 py-1 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={refundValue}
                    onChange={(event) =>
                      setRefundById((prev) => ({ ...prev, [dispute.id]: event.target.value }))
                    }
                    aria-label="Refund amount"
                    placeholder="Refund amount"
                    className="rounded border border-white/20 bg-black/30 px-2 py-1 text-sm text-white"
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <OtwButton
                    variant="gold"
                    disabled={isPending || !canApprove}
                    onClick={() => resolveDispute(dispute, 'APPROVED')}
                  >
                    Record Refund Approval
                  </OtwButton>
                  <OtwButton
                    variant="red"
                    disabled={isPending}
                    onClick={() => resolveDispute(dispute, 'DENIED')}
                  >
                    Deny
                  </OtwButton>
                  <OtwButton
                    variant="outline"
                    disabled={isPending || !notesValue.trim()}
                    onClick={() => resolveDispute(dispute, 'NEEDS_INFO')}
                  >
                    Request More Info
                  </OtwButton>
                </div>
              </>
            ) : (
              <div className="mt-3 space-y-1 text-sm text-white/80">
                {dispute.refundAmount && <p>Approved refund amount ${dispute.refundAmount}</p>}
                {dispute.resolutionNotes && <p>{dispute.resolutionNotes}</p>}
                {dispute.refundSubmission?.stripeRefundId && <p>Stripe refund {dispute.refundSubmission.stripeRefundId}</p>}
                {dispute.refundSubmission && !dispute.refundSubmission.stripeRefundId && <p>Waiting for Stripe reconciliation.</p>}
                {(dispute.refundSubmission || statusById[dispute.id]) && dispute.disputeStatus === 'RESOLVED_APPROVED' && (
                  <OtwButton variant="outline" disabled={isPending} onClick={() => refundAction(dispute, 'reconcile')}>
                    Check Stripe Refund
                  </OtwButton>
                )}
                {refundSubmissionEnabled && dispute.disputeStatus === 'RESOLVED_APPROVED' &&
                  !dispute.refundSubmission && !statusById[dispute.id] && (
                    <OtwButton variant="gold" disabled={isPending} onClick={() => refundAction(dispute, 'submit')}>
                      Submit Card Refund
                    </OtwButton>
                  )}

              </div>
            )}

            {statusById[dispute.id] ? (
              <div className="mt-2 text-sm text-green-400">{statusById[dispute.id]}</div>
            ) : null}
            {errorById[dispute.id] ? (
              <div className="mt-2 text-sm text-red-400">{errorById[dispute.id]}</div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
