import Link from 'next/link';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { registerFleetVehicle, updateFleetVehicle } from './actions';

const labels = { AVAILABLE: 'Available', MAINTENANCE: 'Maintenance', RETIRED: 'Retired' };
const errors: Record<string, string> = {
  invalid: 'Enter valid vehicle details. Remove the driver when retiring a vehicle.',
  duplicateCode: 'This fleet ID already belongs to another vehicle.',
  stale: 'The vehicle changed. Review its current details and try again.',
  busy: 'Finish or reassign active deliveries before changing the vehicle’s driver.',
  alreadyAssigned: 'This driver already has a fleet vehicle.',
};

export default async function FleetPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireRole(['ADMIN']);
  const { error } = await searchParams;
  const db = getPrisma();
  const [vehicles, drivers] = await Promise.all([
    db.fleetVehicle.findMany({ orderBy: { code: 'asc' }, include: {
      changes: { orderBy: { revision: 'desc' }, take: 8 },
    } }),
    db.driverProfile.findMany({
      select: { id: true, user: { select: { name: true, email: true } } },
      orderBy: { user: { name: 'asc' } },
    }),
  ]);
  const names = new Map(drivers.map(({ id, user }) => [id, user.name || user.email]));
  const control = 'rounded border border-white/25 bg-black p-2';
  const message = error && Object.hasOwn(errors, error) ? errors[error] : null;

  return (
    <OtwPageShell>
      <OtwSectionHeader title="Fleet vehicles" />
      <Link href="/admin/drivers" className="text-otwGold underline">Drivers</Link>
      {message && <p role="alert" className="mt-3 rounded border border-white/25 p-3">{message}</p>}
      <OtwCard className="mt-4 p-5">
        <form action={registerFleetVehicle} className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1">Fleet ID
            <input required name="code" maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9\-]{0,31}" className={control} />
          </label>
          <label className="grid gap-1">Vehicle label
            <input required name="label" maxLength={100} className={control} />
          </label>
          <button className="rounded bg-otwGold px-4 py-2 font-semibold text-black">Register vehicle</button>
        </form>
      </OtwCard>
      {vehicles.length === 0 && <p className="mt-4">No fleet vehicles registered.</p>}
      {vehicles.map((vehicle) => (
        <OtwCard key={vehicle.id} className="mt-4 p-5">
          <h2 className="mb-3 text-lg font-semibold">{vehicle.code} · {vehicle.label}</h2>
          <Link className="mb-3 inline-block text-otwGold underline" href={`/admin/fleet/${vehicle.id}/maintenance`}>
            Manage maintenance
          </Link>
          <form action={updateFleetVehicle.bind(null, vehicle.id, vehicle.revision)} className="flex flex-wrap items-end gap-4">
            <label className="grid gap-1">Driver
              <select name="driverId" defaultValue={vehicle.driverId ?? ''} className={control}>
                <option value="">Unassigned</option>
                {drivers.map(({ id }) => <option key={id} value={id}>{names.get(id)}</option>)}
              </select>
            </label>
            <label className="grid gap-1">Status
              <select name="status" defaultValue={vehicle.status} className={control}>
                {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <button className="rounded border border-white/25 px-4 py-2">Save vehicle</button>
          </form>
          <details className="mt-4 text-sm text-white/75">
            <summary className="cursor-pointer">Recent changes</summary>
            <ul className="mt-2 space-y-1">
              {vehicle.changes.map((change) => (
                <li key={change.id}>
                  {change.recordedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC · {labels[change.status]} · {change.driverId ? names.get(change.driverId) || 'Former driver' : 'Unassigned'}
                </li>
              ))}
            </ul>
          </details>
        </OtwCard>
      ))}
    </OtwPageShell>
  );
}
