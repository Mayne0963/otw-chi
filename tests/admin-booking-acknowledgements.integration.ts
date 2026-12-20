import { randomUUID } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import { getAdminBookingAcknowledgement, getBookingAcknowledgementAlerts } from '@/lib/admin-booking-acknowledgements';
import { db } from './postgres';

const { keys } = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  const client = db.$extends({
    query: {
      bookingAcknowledgement: {
        count({ args, query }) {
          return query({ ...args, where: { AND: [args.where ?? {}, { requestId: { in: keys } }] } });
        },
        findMany({ args, query }) {
          return query({ ...args, where: { AND: [args.where ?? {}, { requestId: { in: keys } }] } });
        },
      },
    },
  });
  return { getPrisma: () => client };
});

afterAll(() => db.$disconnect());

it('surfaces review and due jobs without exposing the saved email payload', async () => {
  const nonce = randomUUID();
  const user = await db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
  const now = new Date();
  const setup = async (status: string, offset: number) => {
    const request = await db.deliveryRequest.create({
      data: { userId: user.id, pickupAddress: 'Synthetic pickup', dropoffAddress: 'Synthetic destination', serviceType: 'FOOD' },
    });
    keys.push(request.id);
    await db.bookingAcknowledgement.create({
      data: {
        requestId: request.id, status, attempts: 2, availableAt: new Date(now.getTime() + offset),
        payload: { toEmail: user.email, text: 'Private message body' },
      },
    });
    return request.id;
  };

  const review = await setup('REVIEW', -100);
  const pending = await setup('PENDING', -500);
  const expiredLease = await setup('SENDING', -1000);
  await setup('PENDING', 5000);
  await setup('SENT', -5000);

  const alerts = await getBookingAcknowledgementAlerts(now);
  expect(alerts).toMatchObject({
    available: true, reviewCount: 1, dueCount: 2,
    jobs: [{ requestId: review }, { requestId: expiredLease }, { requestId: pending }],
  });
  const detail = await getAdminBookingAcknowledgement(review);
  expect(detail).toMatchObject({ available: true, job: { requestId: review, status: 'REVIEW', attempts: 2 } });
  expect(JSON.stringify({ alerts, detail })).not.toContain('Private message body');
  expect(JSON.stringify({ alerts, detail })).not.toContain(user.email);
  expect(await getAdminBookingAcknowledgement(randomUUID())).toEqual({ available: true, job: null });
});
