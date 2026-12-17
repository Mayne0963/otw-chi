import { afterEach, expect, it, vi } from 'vitest';
import { sendTransactionalEmail, TransactionalEmailError } from './transactional';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const message = {
  toEmail: 'customer@example.invalid',
  from: 'OTW <fixture@example.invalid>',
  subject: 'Request received',
  html: '<p>Fixture</p>',
  text: 'Fixture',
  idempotencyKey: 'booking-acknowledgement/synthetic-request',
};

it('forwards the saved sender and stable Resend key', async () => {
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ id: 'fixture-email-id' }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await sendTransactionalEmail(message)).toBe('fixture-email-id');
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(new Headers(options.headers).get('idempotency-key')).toBe(message.idempotencyKey);
  expect(JSON.parse(options.body)).toMatchObject({ from: message.from, to: [message.toEmail] });
});

it('keeps recipient data in API errors out of the caller error', async () => {
  vi.stubEnv('RESEND_API_KEY', 'isolated-test-only');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    Response.json({ message: message.toEmail }, { status: 422 }),
  ));
  const send = sendTransactionalEmail(message);
  await expect(send).rejects.toBeInstanceOf(TransactionalEmailError);
  await expect(send).rejects.toMatchObject({ status: 422, message: 'Resend email request failed with status 422' });
});
