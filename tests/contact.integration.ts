import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { submitContactMessage } from '@/app/(marketing)/contact/actions';
import { db } from './postgres';

const { currentUser } = vi.hoisted(() => ({ currentUser: vi.fn(async (): Promise<{ id: string; name: string } | null> => null) }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: currentUser }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path); } }));
afterEach(() => { vi.restoreAllMocks(); currentUser.mockResolvedValue(null); });
afterAll(() => db.$disconnect());

function form(email: string, message: string) {
  const data = new FormData();
  data.set('email', email);
  data.set('message', message);
  return data;
}

it('returns field errors and the entered values without storing an invalid contact', async () => {
  const message = 'Fixture ' + randomUUID();
  expect(await submitContactMessage({}, form('invalid', message))).toMatchObject({
    values: { email: 'invalid', message }, errors: { email: expect.any(Array) },
  });
  expect(await db.contactMessage.count({ where: { message } })).toBe(0);
});

it('retains a failed submission and confirms it after storage recovers', async () => {
  const email = randomUUID() + '@example.invalid';
  const message = 'Synthetic contact';
  vi.spyOn(db.contactMessage, 'createMany').mockRejectedValueOnce(new Error('Database unavailable'));
  const result = await submitContactMessage({}, form(email, message));
  expect(result).toEqual({ values: { email, message }, error: 'Your message could not be saved. Please try again.' });
  expect(await db.contactMessage.count({ where: { email } })).toBe(0);
  await expect(submitContactMessage(result, form(email, message))).rejects.toThrow('/contact?sent=1');
  expect(await db.contactMessage.findMany({ where: { email } })).toMatchObject([{ email, message, userId: null }]);
});

it('confirms a saved message even if secondary lead and analytics writes fail', async () => {
  const email = randomUUID() + '@example.invalid';
  const data = form(email, 'Synthetic persistence first');
  const submissionId = randomUUID();
  data.set('submissionId', submissionId);
  data.set('otwSessionId', randomUUID());
  vi.spyOn(db.otwLead, 'createMany').mockRejectedValueOnce(new Error('Lead storage unavailable'));
  vi.spyOn(db.otwSiteEvent, 'createMany').mockRejectedValueOnce(new Error('Analytics unavailable'));
  await expect(submitContactMessage({}, data)).rejects.toThrow('/contact?sent=1');
  expect(await db.contactMessage.count({ where: { email } })).toBe(1);
  expect(await db.otwLead.count({ where: { id: submissionId } })).toBe(0);
  await expect(submitContactMessage({}, data)).rejects.toThrow('/contact?sent=1');
  expect(await db.otwLead.count({ where: { id: submissionId } })).toBe(1);
  expect(await db.otwSiteEvent.count({ where: { id: submissionId } })).toBe(1);
  expect(await db.contactMessage.count({ where: { email } })).toBe(1);
});

it('persists one message, lead and analytics event across concurrent retries', async () => {
  const email = randomUUID() + '@example.invalid';
  const data = form(email, 'Synthetic concurrent message');
  const id = randomUUID();
  data.set('submissionId', id);
  data.set('otwSessionId', randomUUID());
  await Promise.all(Array.from({ length: 4 }, () =>
    expect(submitContactMessage({}, data)).rejects.toThrow('/contact?sent=1')));
  expect(await db.contactMessage.count({ where: { id } })).toBe(1);
  expect(await db.otwLead.count({ where: { id } })).toBe(1);
  expect(await db.otwSiteEvent.count({ where: { id } })).toBe(1);

  data.set('message', 'Different message');
  expect(await submitContactMessage({}, data)).toMatchObject({ error: expect.stringContaining('has changed') });
  expect(await db.contactMessage.findUniqueOrThrow({ where: { id } }))
    .toMatchObject({ email, message: 'Synthetic concurrent message' });

  const userId = randomUUID();
  await db.user.create({ data: { id: userId, email: userId + '@example.invalid', neonAuthId: userId } });
  currentUser.mockResolvedValue({ id: userId, name: 'Fixture' });
  data.set('message', 'Synthetic concurrent message');
  expect(await submitContactMessage({}, data)).toMatchObject({ error: expect.stringContaining('has changed') });
  expect((await db.contactMessage.findUniqueOrThrow({ where: { id } })).userId).toBeNull();
});

it('rejects malformed submission IDs before persistence', async () => {
  const email = randomUUID() + '@example.invalid';
  const data = form(email, 'Synthetic invalid identifier');
  data.set('submissionId', '../invalid');
  expect(await submitContactMessage({}, data)).toMatchObject({ error: expect.stringContaining('could not be verified') });
  expect(await db.contactMessage.count({ where: { email } })).toBe(0);
});
