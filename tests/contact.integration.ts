import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { submitContactMessage } from '@/app/(marketing)/contact/actions';
import { db } from './postgres';
import { saveContactSubmission } from '@/lib/contact-submission';

vi.mock('server-only', () => ({}));
const { currentUser } = vi.hoisted(() => ({ currentUser: vi.fn(async (): Promise<{ id: string; name: string } | null> => null) }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: currentUser }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path); } }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); currentUser.mockResolvedValue(null); });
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
  vi.spyOn(db, '$transaction').mockRejectedValueOnce(new Error('Database unavailable'));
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

it('serializes email limits across workers and preserves retries at quota', async () => {
  vi.stubEnv('OTW_CONTACT_EMAIL_HOURLY_LIMIT', '2');
  const email = randomUUID() + '@example.invalid';
  const inputs = [0, 1, 2].map(() => ({ id: randomUUID(), userId: null, email, message: 'Synthetic quota' }));
  const results = await Promise.all(inputs.map((input) => saveContactSubmission(db, input, null)));
  expect(results.filter((result) => result === 'saved')).toHaveLength(2);
  expect(results.filter((result) => result === 'limited')).toHaveLength(1);
  const saved = inputs[results.indexOf('saved')];
  expect(await saveContactSubmission(db, saved, null)).toBe('saved');
  expect(await saveContactSubmission(db, { ...saved, id: randomUUID(), email: email.toUpperCase() }, null)).toBe('limited');
  expect(await db.contactMessage.count({ where: { email } })).toBe(2);
});

it('shares a source limit across emails and releases it at the hourly boundary', async () => {
  vi.stubEnv('OTW_CONTACT_SOURCE_HOURLY_LIMIT', '1');
  const now = new Date();
  const source = '2001:db8:' + Math.floor(Math.random() * 65535).toString(16) + '::1';
  const first = { id: randomUUID(), userId: null, email: randomUUID() + '@example.invalid', message: 'Synthetic source quota' };
  const second = { ...first, id: randomUUID(), email: randomUUID() + '@example.invalid' };
  expect(await saveContactSubmission(db, first, source, now)).toBe('saved');
  expect(await saveContactSubmission(db, second, source, now)).toBe('limited');
  const stored = await db.contactMessage.findUniqueOrThrow({ where: { id: first.id } });
  expect(stored.admissionSource).toMatch(/^[a-f0-9]{64}$/);
  expect(stored.admissionSource).not.toContain(source);
  expect(await saveContactSubmission(db, second, source, new Date(now.getTime() + 3_600_000))).toBe('saved');
});

it('declines invalid configuration and missing trusted Vercel source before persistence', async () => {
  const input = { id: randomUUID(), userId: null, email: randomUUID() + '@example.invalid', message: 'Synthetic policy' };
  vi.stubEnv('OTW_CONTACT_EMAIL_HOURLY_LIMIT', 'invalid');
  expect(await saveContactSubmission(db, input, null)).toBe('unavailable');
  vi.stubEnv('OTW_CONTACT_EMAIL_HOURLY_LIMIT', '5');
  vi.stubEnv('VERCEL', '1');
  expect(await saveContactSubmission(db, input, null)).toBe('unavailable');
  expect(await db.contactMessage.count({ where: { id: input.id } })).toBe(0);
});

it('returns quota feedback with retained values before any new lead or event', async () => {
  vi.stubEnv('OTW_CONTACT_EMAIL_HOURLY_LIMIT', '1');
  const email = randomUUID() + '@example.invalid';
  const first = form(email, 'First synthetic contact');
  first.set('submissionId', randomUUID());
  await expect(submitContactMessage({}, first)).rejects.toThrow('/contact?sent=1');
  const second = form(email, 'Second synthetic contact');
  const secondId = randomUUID();
  second.set('submissionId', secondId);
  second.set('otwSessionId', randomUUID());
  expect(await submitContactMessage({}, second)).toEqual({
    values: { email, message: 'Second synthetic contact' },
    error: 'Too many messages were sent recently. Please try again in an hour.',
  });
  expect(await db.contactMessage.count({ where: { id: secondId } })).toBe(0);
  expect(await db.otwLead.count({ where: { id: secondId } })).toBe(0);
  expect(await db.otwSiteEvent.count({ where: { id: secondId } })).toBe(0);
});

it('emails the owner for every saved contact message, even when its lead record fails', async () => {
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', 'owner@example.invalid');
  const send = vi.fn(async (..._args: [string, RequestInit]) => Response.json({ id: 'fixture' }));
  vi.stubGlobal('fetch', send);
  try {
    for (const leadFails of [false, true]) {
      const email = randomUUID() + '@example.invalid';
      if (leadFails) vi.spyOn(db.otwLead, 'createMany').mockRejectedValueOnce(new Error('Lead storage unavailable'));
      await expect(submitContactMessage({}, form(email, 'Synthetic owner alert'))).rejects.toThrow('/contact?sent=1');
      const body = JSON.parse(String(send.mock.lastCall?.[1].body));
      expect(body).toMatchObject({ to: ['owner@example.invalid'], reply_to: email });
      expect(body.text).toContain('Synthetic owner alert');
    }
    expect(send).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
});
