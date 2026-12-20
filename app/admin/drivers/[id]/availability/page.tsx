import Link from 'next/link';
import { notFound } from 'next/navigation';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { addAvailability, withdrawAvailability } from './actions';

export default async function DriverAvailabilityPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  await requireRole(['ADMIN']);
  const { id } = await params;
  const { error } = await searchParams;
  const now = new Date();
  const driver = await getPrisma().driverProfile.findUnique({
    where: { id },
    select: {
      user: { select: { name: true, email: true } },
      availabilityWindows: {
        where: { endsAt: { gt: now }, withdrawnAt: null },
        orderBy: { startsAt: 'asc' },
      },
    },
  });
  if (!driver) notFound();
  const date = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  });

  return (
    <OtwPageShell>
      <OtwSectionHeader title="Driver availability" subtitle={driver.user.name || driver.user.email} />
      <Link className="text-otwGold underline" href={`/admin/drivers/${id}`}>Back to driver</Link>
      <OtwCard className="mt-4 p-6">
        {error === 'range' && <p role="alert">Enter valid UTC times and an end time after the start and the current time.</p>}
        <form action={addAvailability.bind(null, id)} className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1">
            Starts at (UTC)
            <input required name="startsAt" type="datetime-local" className="rounded border bg-black p-2" />
          </label>
          <label className="grid gap-1">
            Ends at (UTC)
            <input required name="endsAt" type="datetime-local" className="rounded border bg-black p-2" />
          </label>
          <button className="rounded bg-otwGold px-4 py-2 font-semibold text-black">Add window</button>
        </form>
      </OtwCard>
      <OtwCard className="mt-4 p-6">
        <h2 className="text-lg font-semibold">Current and upcoming windows</h2>
        <p className="text-sm text-white/70">Review existing assignments separately when withdrawing a window.</p>
        {driver.availabilityWindows.length === 0 && <p className="mt-3">No availability scheduled.</p>}
        <ul className="divide-y divide-white/15">
          {driver.availabilityWindows.map((window) => (
            <li key={window.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span>{date.formatRange(window.startsAt, window.endsAt)} UTC</span>
              <form action={withdrawAvailability.bind(null, id, window.id)}>
                <button className="rounded border border-white/30 px-3 py-2">Withdraw</button>
              </form>
            </li>
          ))}
        </ul>
      </OtwCard>
    </OtwPageShell>
  );
}
