import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { lockDriverProfile } from './driver-assignment';

async function withPayoutAccount<T>(driverId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return getPrisma().$transaction(async (tx) => {
    const profile = await tx.driverProfile.findUnique({ where: { userId: driverId }, select: { id: true } });
    if (!profile || !(await lockDriverProfile(tx, profile.id))) return null;
    return work(tx);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

async function unreservedDriverEarnings(tx: Prisma.TransactionClient, driverId: string) {
  const [earnings, paid] = await Promise.all([
    tx.driverEarnings.findUnique({ where: { driverId }, select: { amount: true, amountCents: true } }),
    tx.driverPayout.aggregate({ where: { driverId, status: 'paid' }, _sum: { totalCents: true } }),
  ]);
  return (earnings?.amountCents ?? earnings?.amount ?? 0) - (paid._sum.totalCents ?? 0);
}

export async function reserveDriverPayout(driverId: string) {
  return withPayoutAccount(driverId, async (tx) => {
    const pending = await tx.driverPayout.findFirst({
      where: { driverId, status: 'processing' }, orderBy: { createdAt: 'asc' },
    });
    if (pending) return pending;

    const totalCents = await unreservedDriverEarnings(tx, driverId);
    if (totalCents <= 0) return null;

    const payout = await tx.driverPayout.create({ data: { driverId, totalCents, status: 'processing', payoutMethod: 'manual' } });
    await tx.driverEarnings.updateMany({ where: { driverId, status: 'available' }, data: { status: 'pending' } });
    return payout;
  });
}

export async function settleDriverPayout(
  payoutId: string, driverId: string, method: 'manual' | 'stripe', outcome: 'paid' | 'failed',
) {
  return withPayoutAccount(driverId, async (tx) => {
    if (outcome === 'paid' && method === 'manual') {
      const payout = await tx.driverPayout.findFirst({
        where: { id: payoutId, driverId, status: 'processing', payoutMethod: 'manual' },
        select: { totalCents: true },
      });
      if (!payout || payout.totalCents <= 0 || payout.totalCents > await unreservedDriverEarnings(tx, driverId)) return false;
    }
    const update = await tx.driverPayout.updateMany({
      where: { id: payoutId, driverId, status: 'processing', payoutMethod: method },
      data: { status: outcome },
    });
    if (!update.count) return false;
    const otherPending = await tx.driverPayout.count({ where: { driverId, status: 'processing' } });
    if (!otherPending) {
      await tx.driverEarnings.updateMany({
        where: { driverId, status: 'pending' },
        data: { status: outcome === 'paid' ? 'paid' : 'available' },
      });
    }
    return true;
  });
}

export async function claimDriverPayoutForStripe(payoutId: string, driverId: string) {
  return withPayoutAccount(driverId, async (tx) => {
    // Historical duplicate reservations need review before sending money.
    if (await tx.driverPayout.count({ where: { driverId, status: 'processing' } }) !== 1) return false;
    const payout = await tx.driverPayout.findFirst({
      where: { id: payoutId, driverId, status: 'processing', payoutMethod: 'manual' },
      select: { totalCents: true },
    });
    if (!payout || payout.totalCents <= 0 || payout.totalCents > await unreservedDriverEarnings(tx, driverId)) return false;
    const update = await tx.driverPayout.updateMany({
      where: { id: payoutId, driverId, status: 'processing', payoutMethod: 'manual' },
      data: { payoutMethod: 'stripe' },
    });
    return update.count === 1;
  });
}
