import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { closeMaintenance, scheduleMaintenance } from './actions';

const errors: Record<string, string> = {
  window: 'Enter a work summary and a valid UTC window ending in the future.',
  outcome: 'Choose whether the work was completed or canceled.',
  cost: 'Enter a nonnegative amount in US dollars with up to two decimal places.',
};

export default async function MaintenancePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  await requireRole(['ADMIN']);
  const { id } = await params;
  const { error } = await searchParams;
  const vehicle = await getPrisma().fleetVehicle.findUnique({
    where: { id },
    select: { code: true, label: true, maintenance: { orderBy: { startsAt: 'desc' } } },
  });
  if (!vehicle) notFound();
  const message = error && Object.hasOwn(errors, error) ? errors[error] : null;
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const input = 'rounded border border-white/25 bg-black p-2';

  return (
    <OtwPageShell>
      <OtwSectionHeader title="Vehicle maintenance" subtitle={`${vehicle.code} · ${vehicle.label}`} />
      <Link href="/admin/fleet" className="text-otwGold underline">Back to fleet</Link>
      {message && <p role="alert" className="mt-3">{message}</p>}
      <OtwCard className="mt-4 p-5">
        <form action={scheduleMaintenance.bind(null, id, randomUUID())} className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1">Work summary
            <input name="summary" required maxLength={160} className={input} />
          </label>
          <label className="grid gap-1">Starts at (UTC)
            <input type="datetime-local" name="startsAt" required className={input} />
          </label>
          <label className="grid gap-1">Ends at (UTC)
            <input type="datetime-local" name="endsAt" required className={input} />
          </label>
          <button className="rounded bg-otwGold px-4 py-2 font-semibold text-black">Schedule maintenance</button>
        </form>
      </OtwCard>
      <OtwCard className="mt-4 p-5">
        <h2 className="text-lg font-semibold">Maintenance history</h2>
        {vehicle.maintenance.length === 0 && <p className="mt-3">No maintenance recorded.</p>}
        <ul className="divide-y divide-white/15">
          {vehicle.maintenance.map((window) => (
            <li key={window.id} className="space-y-2 py-3">
              <p className="font-semibold">{window.summary}</p>
              <p className="text-sm text-white/75">{date.formatRange(window.startsAt, window.endsAt)} UTC</p>
              <p className="text-sm text-white/75">
                {window.outcome === 'COMPLETED' ? 'Completed' : window.outcome === 'CANCELED' ? 'Canceled' :
                  window.endsAt <= now ? 'Window ended' : window.startsAt > now ? 'Scheduled' : 'In window'}
                {window.actualCostCents !== null && ` · Actual cost ${money.format(window.actualCostCents / 100)}`}
              </p>
              {!window.outcome && (
                <form action={closeMaintenance.bind(null, id, window.id)} className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1 text-sm">Actual cost (USD, optional)
                    <input name="actualCost" inputMode="decimal" className={input} />
                  </label>
                  <button name="outcome" value="COMPLETED" className="rounded border border-white/25 px-4 py-2">Complete</button>
                  <button name="outcome" value="CANCELED" className="rounded border border-white/25 px-4 py-2">Cancel maintenance</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </OtwCard>
    </OtwPageShell>
  );
}
