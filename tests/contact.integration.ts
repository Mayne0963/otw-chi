import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { submitContactMessage } from '@/app/(marketing)/contact/actions';
import { db } from './postgres';

vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: async () => null }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path); } }));
afterEach(() => vi.restoreAllMocks());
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
  vi.spyOn(db.contactMessage, 'create').mockRejectedValueOnce(new Error('Database unavailable'));
  const result = await submitContactMessage({}, form(email, message));
  expect(result).toEqual({ values: { email, message }, error: 'Your message could not be saved. Please try again.' });
  expect(await db.contactMessage.count({ where: { email } })).toBe(0);
  await expect(submitContactMessage(result, form(email, message))).rejects.toThrow('/contact?sent=1');
  expect(await db.contactMessage.findMany({ where: { email } })).toMatchObject([{ email, message, userId: null }]);
});

it('confirms a saved message even if secondary lead and analytics writes fail', async () => {
  const email = randomUUID() + '@example.invalid';
  const data = form(email, 'Synthetic persistence first');
  data.set('otwSessionId', randomUUID());
  vi.spyOn(db.otwLead, 'create').mockRejectedValueOnce(new Error('Lead storage unavailable'));
  vi.spyOn(db.otwSiteEvent, 'create').mockRejectedValueOnce(new Error('Analytics unavailable'));
  await expect(submitContactMessage({}, data)).rejects.toThrow('/contact?sent=1');
  expect(await db.contactMessage.count({ where: { email } })).toBe(1);
});
