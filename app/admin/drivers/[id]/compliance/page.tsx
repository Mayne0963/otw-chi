import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { DRIVER_COMPLIANCE_LABELS } from '@/lib/driver-compliance';
import { recordCompliance, revokeCompliance } from './actions';

export default async function DriverCompliancePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  await requireRole(['ADMIN']);
  const { id } = await params;
  const { error } = await searchParams;
  const driver = await getPrisma().driverProfile.findUnique({
    where: { id },
    select: {
      user: { select: { name: true, email: true } },
      complianceReviews: { orderBy: { verifiedAt: 'desc' } },
    },
  });
  if (!driver) notFound();
  const now = new Date();

  return (
    <OtwPageShell>
      <OtwSectionHeader title="Driver compliance" subtitle={driver.user.name || driver.user.email} />
      <Link className="text-otwGold underline" href={`/admin/drivers/${id}`}>Back to driver</Link>
      <OtwCard className="mt-4 p-6">
        <p className="mb-3 text-sm text-white/70">Record a completed review. Saving closes the previous review of the same type.</p>
        {error === 'invalid' && <p role="alert">Choose a review type and a valid date of today or later in UTC.</p>}
        <form action={recordCompliance.bind(null, id, randomUUID())} className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1">
            Review type
            <select required name="kind" className="rounded border bg-black p-2">
              {Object.entries(DRIVER_COMPLIANCE_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>{label}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Valid through (UTC)
            <input required name="validThrough" type="date" min={now.toISOString().slice(0, 10)} className="rounded border bg-black p-2" />
          </label>
          <button className="rounded bg-otwGold px-4 py-2 font-semibold text-black">Record review</button>
        </form>
      </OtwCard>
      <OtwCard className="mt-4 p-6">
        <h2 className="text-lg font-semibold">Review history</h2>
        {driver.complianceReviews.length === 0 && <p className="mt-3">No reviews recorded.</p>}
        <ul className="divide-y divide-white/15">
          {driver.complianceReviews.map((review) => {
            const validThrough = new Date(review.expiresAt.getTime() - 1).toISOString().slice(0, 10);
            const status = review.revokedAt ? 'Closed' : review.expiresAt <= now ? 'Expired' : 'Current';
            return (
              <li key={review.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p>{DRIVER_COMPLIANCE_LABELS[review.kind]} · {status}</p>
                  <p className="text-sm text-white/70">Valid through {validThrough} UTC · Verified {review.verifiedAt.toISOString().slice(0, 10)} UTC</p>
                </div>
                {!review.revokedAt && review.expiresAt > now && (
                  <form action={revokeCompliance.bind(null, id, review.id)}>
                    <button className="rounded border border-white/30 px-3 py-2">Revoke</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </OtwCard>
    </OtwPageShell>
  );
}
