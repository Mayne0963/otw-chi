import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/automation/intake/route';

const mocks = vi.hoisted(() => ({
  store: vi.fn(),
  delivered: vi.fn(),
  failed: vi.fn(),
  zap: vi.fn(),
  slack: vi.fn(),
  mail: vi.fn(),
}));
vi.mock('@/lib/automation/storage', () => ({
  persistAutomationIntakeRecord: mocks.store,
  markAutomationIntakeZapierDelivered: mocks.delivered,
  markAutomationIntakeZapierFailed: mocks.failed,
}));
vi.mock('@/lib/automation/zapier', () => ({ sendAutomationIntakeToZapier: mocks.zap }));
vi.mock('@/lib/otw-slack', () => ({
  canSendSlackOtwIntakeAlerts: () => true,
  sendSlackOtwAutomationAlert: mocks.slack,
}));
vi.mock('@/lib/email/transactional', () => ({ canSendTransactionalEmails: () => true }));
vi.mock('@/lib/customer-acknowledgements', () => ({
  sendAutomationAcknowledgementEmail: mocks.mail,
}));

const json = JSON.stringify({
  businessType: 'otw',
  customerName: 'Zoë',
  phone: '5550100',
  email: 'test@example.com',
  serviceType: 'courier',
  pickupAddress: 'A',
  dropoffAddress: 'B',
  price: 10,
  source: 'web',
});
function submit(content: string, length?: string) {
  const bytes = new TextEncoder().encode(content);
  const cut = bytes.indexOf(195) + 1;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, cut));
      controller.enqueue(bytes.slice(cut));
      controller.close();
    },
  });
  return POST(
    new Request('https://example.com/api/automation/intake', {
      method: 'POST',
      headers: length ? { 'content-length': length } : {},
      body,
      duplex: 'half',
    } as RequestInit),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.zap.mockResolvedValue({ ok: true, status: 200 });
});
afterEach(() => vi.restoreAllMocks());
it.each([undefined, '12', '20001'])(
  'rejects extra UTF-8 bytes with length %s before side effects',
  async (length) => {
    expect((await submit(json.padEnd(20000), length)).status).toBe(413);
    for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
  },
);
it('rejects malformed JSON before storage', async () => {
  expect((await submit('{')).status).toBe(400);
  expect(mocks.store).not.toHaveBeenCalled();
});
it('accepts exactly 20000 bytes across a split character and redacts notification errors', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.slack.mockRejectedValue(new Error('private-slack'));
  mocks.mail.mockRejectedValue(new Error('private-mail'));
  const response = await submit(json.padEnd(19999));
  expect(response.status).toBe(200);
  const { id } = await response.json();
  expect(mocks.store).toHaveBeenCalledWith(
    expect.objectContaining({ customerName: 'Zoë' }),
    expect.objectContaining({ requestId: id }),
  );
  expect(mocks.delivered).toHaveBeenCalledWith(id, 200);
  for (const mock of [mocks.slack, mocks.mail, mocks.zap]) expect(mock).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledTimes(2);
  expect(log.mock.calls.flat().map(String).join()).not.toContain('private-');
});
it('records rejection against the saved ID and withholds downstream confirmations', async () => {
  const result = { ok: false, code: 'ZAPIER_REJECTED', status: 400, message: 'Rejected' };
  mocks.zap.mockResolvedValue(result);
  expect((await submit(json)).status).toBe(502);
  expect(mocks.failed).toHaveBeenCalledWith(mocks.store.mock.calls[0][1].requestId, result);
  for (const mock of [mocks.delivered, mocks.slack, mocks.mail])
    expect(mock).not.toHaveBeenCalled();
});
