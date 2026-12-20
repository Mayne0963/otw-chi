'use server';

import { FleetVehicleStatus } from '@prisma/client';
import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { DRIVER_ACTIVE_REQUEST_STATUSES, lockDriverProfile } from '@/lib/driver-assignment';

const fleetPath = '/admin/fleet';

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

export async function registerFleetVehicle(form: FormData) {
  const actor = await requireRole(['ADMIN']);
  const code = field(form, 'code').toUpperCase();
  const label = field(form, 'label');
  if (!/^[A-Z0-9][A-Z0-9-]{0,31}$/.test(code) || !label || label.length > 100) {
    redirect(fleetPath + '?error=invalid');
  }

  const registered = await getPrisma().$transaction(async (tx) => {
    const vehicle = await tx.fleetVehicle.createManyAndReturn({
      data: { code, label },
      skipDuplicates: true,
      select: { id: true, status: true, revision: true },
    });
    if (vehicle.length) {
      const [{ id, status, revision }] = vehicle;
      await tx.fleetVehicleChange.create({ data: { vehicleId: id, status, revision, actorId: actor.id } });
      return true;
    }
    const existing = await tx.fleetVehicle.findUnique({ where: { code }, select: { label: true } });
    return existing?.label === label;
  });
  redirect(registered ? fleetPath : fleetPath + '?error=duplicateCode');
}

export async function updateFleetVehicle(vehicleId: string, revision: number, form: FormData) {
  const actor = await requireRole(['ADMIN']);
  const status = Object.values(FleetVehicleStatus).find((value) => value === field(form, 'status'));
  const driverId = field(form, 'driverId') || null;
  if (!status || (status === 'RETIRED' && driverId)) redirect(fleetPath + '?error=invalid');

  const result = await getPrisma().$transaction(async (tx) => {
    const vehicle = await tx.fleetVehicle.findUnique({ where: { id: vehicleId } });
    if (!vehicle || vehicle.revision !== revision) return 'stale';
    if (vehicle.driverId === driverId && vehicle.status === status) return null;

    const drivers = [...new Set([vehicle.driverId, driverId].filter((id): id is string => id !== null))].sort();
    for (const id of drivers) {
      if (!(await lockDriverProfile(tx, id))) return 'invalid';
    }

    if (vehicle.driverId !== driverId) {
      const active = await tx.deliveryRequest.findFirst({
        where: { assignedDriverId: { in: drivers }, status: { in: DRIVER_ACTIVE_REQUEST_STATUSES } },
        select: { id: true },
      });
      if (active) return 'busy';

      if (driverId && await tx.fleetVehicle.findUnique({ where: { driverId }, select: { id: true } })) {
        return 'alreadyAssigned';
      }
    }

    const nextRevision = revision + 1;
    const updated = await tx.fleetVehicle.updateMany({
      where: { id: vehicleId, revision },
      data: { driverId, status, revision: nextRevision },
    });
    if (!updated.count) return 'stale';
    await tx.fleetVehicleChange.create({
      data: { vehicleId, driverId, status, revision: nextRevision, actorId: actor.id },
    });
    return null;
  }, { isolationLevel: 'ReadCommitted' });
  redirect(result ? fleetPath + '?error=' + result : fleetPath);
}
