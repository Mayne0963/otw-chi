'use server';

import type { Prisma } from '@prisma/client';
import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { parseUtcMinute } from '@/lib/utc-minute';

async function lockMaintenanceVehicle(tx: Prisma.TransactionClient, id: string) {
  const [vehicle] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "FleetVehicle" WHERE id = ${id} FOR UPDATE`;
  if (!vehicle) notFound();
}

export async function scheduleMaintenance(vehicleId: string, windowId: string, data: FormData) {
  const actor = await requireRole(['ADMIN']);
  const path = `/admin/fleet/${encodeURIComponent(vehicleId)}/maintenance`;
  const startsAt = parseUtcMinute(data.get('startsAt'));
  const endsAt = parseUtcMinute(data.get('endsAt'));
  const rawSummary = data.get('summary');
  const summary = typeof rawSummary === 'string' ? rawSummary.trim() : '';
  if (!startsAt || !endsAt || endsAt <= startsAt || !summary || summary.length > 160) {
    redirect(path + '?error=window');
  }
  const scheduled = await getPrisma().$transaction(async (tx) => {
    await lockMaintenanceVehicle(tx, vehicleId);
    const prior = await tx.fleetMaintenanceWindow.findFirst({ where: { id: windowId, vehicleId } });
    if (prior) return true;
    if (endsAt <= new Date()) return false;
    await tx.fleetMaintenanceWindow.create({
      data: { id: windowId, vehicleId, startsAt, endsAt, summary, recordedById: actor.id },
    });
    return true;
  }, { isolationLevel: 'ReadCommitted' });
  redirect(scheduled ? path : path + '?error=window');
}

export async function closeMaintenance(vehicleId: string, windowId: string, data: FormData) {
  const actor = await requireRole(['ADMIN']);
  const path = `/admin/fleet/${encodeURIComponent(vehicleId)}/maintenance`;
  const outcome = data.get('outcome');
  if (outcome !== 'COMPLETED' && outcome !== 'CANCELED') redirect(path + '?error=outcome');
  const rawCost = data.get('actualCost');
  const dollars = typeof rawCost === 'string' ? rawCost.trim() : '';
  let actualCostCents: number | null = null;
  if (outcome === 'COMPLETED' && dollars) {
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(dollars)) redirect(path + '?error=cost');
    const [whole, decimal = ''] = dollars.split('.');
    actualCostCents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  }
  await getPrisma().$transaction(async (tx) => {
    await lockMaintenanceVehicle(tx, vehicleId);
    await tx.fleetMaintenanceWindow.updateMany({
      where: { vehicleId, id: windowId, outcome: null },
      data: { outcome, actualCostCents, closedAt: new Date(), closedById: actor.id },
    });
  }, { isolationLevel: 'ReadCommitted' });
  redirect(path);
}
