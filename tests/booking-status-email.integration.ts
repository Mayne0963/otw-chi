import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { notifyOwnerOfBooking, sendBookingStatusEmail } from '@/lib/booking-status-email';
import { cancelDeliveryRequest } from '@/lib/delivery-submit';
import { db } from './postgres';

vi.mock('server-only', () => ({}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), cache: (fn: unknown) => fn }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { prisma: db, getPrisma: () => db };
});
const send = vi.fn(async (..._args: [string, RequestInit]) => Response.json({ id: 'fixture' }));
const sent = () => send.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
beforeEach(() => {
  send.mockClear();
  vi.stubGlobal('fetch', send);
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  vi.stubEnv('FROM_EMAIL', 'hello@example.invalid');
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', 'owner@example.invalid');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(() => db.$disconnect());

async function booking(status: 'REQUESTED' | 'ASSIGNED') {
  const id = randomUUID();
  const email = id + '@example.invalid';
  await db.user.create({ data: { id, email, neonAuthId: id } });
  const row = await db.deliveryRequest.create({ data: {
    userId: id, status, serviceType: 'FOOD', pickupAddress: '100 Pickup', dropoffAddress: '200 Dropoff',
    scheduledFor: new Date('2027-01-05T23:00:00Z'), isScheduled: true, deliveryFeePaid: true,
  } });
  return { id: row.id, userId: id, email };
}

it('confirms only a booking that OTW has actually assigned', async () => {
  const pending = await booking('REQUESTED');
  await sendBookingStatusEmail(pending.id, 'CONFIRMED');
  expect(send).not.toHaveBeenCalled();
  const assigned = await booking('ASSIGNED');
  await sendBookingStatusEmail(assigned.id, 'CONFIRMED');
  expect(sent()).toMatchObject([{ to: [assigned.email], subject: 'Your OTW booking is confirmed' }]);
  expect(sent()[0].text).toContain('Tuesday, January 5, 2027 at 6:00 PM');
});

it('sends one cancellation email and never blocks a cancellation on email failure', async () => {
  const first = await booking('REQUESTED');
  await cancelDeliveryRequest(first.id, first.userId);
  await cancelDeliveryRequest(first.id, first.userId);
  expect(sent()).toMatchObject([{ to: [first.email], subject: 'Your OTW booking was canceled' }]);
  send.mockRejectedValueOnce(new Error('Provider unavailable'));
  const second = await booking('REQUESTED');
  await cancelDeliveryRequest(second.id, second.userId);
  expect((await db.deliveryRequest.findUniqueOrThrow({ where: { id: second.id } })).status).toBe('CANCELED');
});

it('alerts the owner to a new operational booking and stays quiet to customers without a verified sender', async () => {
  vi.stubEnv('FROM_EMAIL', '');
  const row = await booking('ASSIGNED');
  await sendBookingStatusEmail(row.id, 'CONFIRMED');
  await notifyOwnerOfBooking(row.id);
  expect(sent()).toMatchObject([{ to: ['owner@example.invalid'], reply_to: row.email, subject: 'New OTW booking' }]);
});
