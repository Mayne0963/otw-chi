'use server';

import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { lockDriverProfile } from '@/lib/driver-assignment';
import { isDriverComplianceKind } from '@/lib/driver-compliance';

export async function recordCompliance(driverId: string, reviewId: string, data: FormData) {
  const actor = await requireRole(['ADMIN']);
  const path = `/admin/drivers/${encodeURIComponent(driverId)}/compliance`;
  const kind = data.get('kind');
  const validThrough = data.get('validThrough');
  if (!isDriverComplianceKind(kind) ||
      typeof validThrough !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(validThrough)) {
    redirect(path + '?error=invalid');
  }
  const day = new Date(validThrough + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== validThrough) {
    redirect(path + '?error=invalid');
  }
  const expiresAt = new Date(day.getTime() + 86_400_000);

  const saved = await getPrisma().$transaction(async (tx) => {
    if (!(await lockDriverProfile(tx, driverId))) notFound();
    const replay = await tx.driverComplianceReview.findFirst({ where: { id: reviewId, driverId } });
    if (replay) return true;
    const now = new Date();
    if (expiresAt <= now) return false;
    await tx.driverComplianceReview.updateMany({
      where: { driverId, kind, revokedAt: null },
      data: { revokedAt: now, revokedById: actor.id },
    });
    await tx.driverComplianceReview.create({
      data: { id: reviewId, driverId, kind, verifiedAt: now, expiresAt, verifiedById: actor.id },
    });
    return true;
  }, { isolationLevel: 'ReadCommitted' });
  redirect(saved ? path : path + '?error=invalid');
}

export async function revokeCompliance(driverId: string, reviewId: string) {
  const actor = await requireRole(['ADMIN']);
  await getPrisma().$transaction(async (tx) => {
    if (!(await lockDriverProfile(tx, driverId))) notFound();
    await tx.driverComplianceReview.updateMany({
      where: { id: reviewId, driverId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actor.id },
    });
  }, { isolationLevel: 'ReadCommitted' });
  redirect(`/admin/drivers/${encodeURIComponent(driverId)}/compliance`);
}
