'use server';

import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { lockDriverProfile } from '@/lib/driver-assignment';

import { parseUtcMinute } from '@/lib/utc-minute';

export async function addAvailability(driverId: string, data: FormData) {
  const actor = await requireRole(['ADMIN']);
  const path = `/admin/drivers/${encodeURIComponent(driverId)}/availability`;
  const startsAt = parseUtcMinute(data.get('startsAt'));
  const endsAt = parseUtcMinute(data.get('endsAt'));
  if (!startsAt || !endsAt || endsAt <= startsAt || endsAt <= new Date()) {
    redirect(path + '?error=range');
  }

  await getPrisma().$transaction(async (tx) => {
    if (!(await lockDriverProfile(tx, driverId))) notFound();
    const duplicate = await tx.driverAvailabilityWindow.findFirst({
      where: { driverId, startsAt, endsAt, withdrawnAt: null },
      select: { id: true },
    });
    if (!duplicate) {
      await tx.driverAvailabilityWindow.create({
        data: { driverId, startsAt, endsAt, createdByUserId: actor.id },
      });
    }
  }, { isolationLevel: 'ReadCommitted' });
  redirect(path);
}

export async function withdrawAvailability(driverId: string, windowId: string) {
  const actor = await requireRole(['ADMIN']);
  await getPrisma().$transaction(async (tx) => {
    if (!(await lockDriverProfile(tx, driverId))) notFound();
    await tx.driverAvailabilityWindow.updateMany({
      where: { id: windowId, driverId, withdrawnAt: null, endsAt: { gt: new Date() } },
      data: { withdrawnAt: new Date(), withdrawnByUserId: actor.id },
    });
  }, { isolationLevel: 'ReadCommitted' });
  redirect(`/admin/drivers/${encodeURIComponent(driverId)}/availability`);
}
