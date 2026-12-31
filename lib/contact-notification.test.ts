import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { notifyContactMessage } from './contact-notification';

const message = { id: 'm1', email: 'customer@example.test', message: '<b>Hello</b>' };

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', 'owner@example.test');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('emails the owner, replies to the customer and escapes HTML', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'e1' })));
  vi.stubGlobal('fetch', fetchMock);
  expect(await notifyContactMessage(message)).toBe(true);
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.to).toEqual(['owner@example.test']);
  expect(body.reply_to).toBe('customer@example.test');
  expect(body.html).toContain('&lt;b&gt;Hello');
});

it('does not throw when the provider rejects the email', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 422 })));
  expect(await notifyContactMessage(message)).toBe(false);
});

it('sends nothing when no inbox is configured', async () => {
  vi.stubEnv('CONTACT_NOTIFICATION_EMAIL', '');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  expect(await notifyContactMessage(message)).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});
