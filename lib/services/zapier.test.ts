import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { automationIntakeSchema } from '@/lib/automation/intake';
import { sendAutomationIntakeToZapier } from '@/lib/automation/zapier';
import { sendZapierWebhook } from './zapier';

const url = 'https://hooks.zapier.com/hooks/catch/123/private-token/';
const context = { requestId: 'req_123', submittedAt: '2026-12-15T00:00:00Z' };
const payload = automationIntakeSchema.parse({
  businessType: 'broski',
  customerName: 'Jordan Lee',
  phone: '+12605550123',
  email: 'jordan@example.com',
  serviceType: 'catering',
  address: '123 Main St',
  source: 'website',
  notes: 'Leave at front desk',
  price: '42.50',
});
const post = vi.fn();
beforeEach(() => {
  vi.stubEnv('ZAPIER_WEBHOOK_URL', url);
  vi.stubEnv('ZAPIER_WEBHOOK_URLS', '');
  vi.stubGlobal('fetch', post.mockReset());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each([
  { name: 'intake', send: async () => (await sendAutomationIntakeToZapier(payload, context)).ok },
  { name: 'payment', send: () => sendZapierWebhook('payment_received', context) },
])('$name webhook', ({ send }) => {
  it('deduplicates configured destinations and rejects redirects', async () => {
    vi.stubEnv('ZAPIER_WEBHOOK_URLS', url + ', ' + url);
    post.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await send()).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ redirect: 'error', method: 'POST' }),
    );
    expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject(context);
  });
  it.each([
    'http://hooks.zapier.com/hooks/catch/123/private-token/',
    'https://other.invalid/private-token',
    url + '../../../../private-token',
  ])('rejects mixed configuration %s before sending', async (bad) => {
    vi.stubEnv('ZAPIER_WEBHOOK_URLS', url + ',' + bad);
    expect(await send()).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private-token');
  });
  it('omits rejected response content and endpoint', async () => {
    post.mockResolvedValue(new Response('customer-secret', { status: 400 }));
    expect(await send()).toBe(false);
    const log = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(log).toContain('400');
    expect(log).not.toMatch(/private-token|customer-secret/);
  });
  it('omits transport exceptions even after retries', async () => {
    post.mockRejectedValue(new Error(url));
    expect(await send()).toBe(false);
    expect(vi.mocked(console.error).mock.calls.flat().map(String).join()).not.toContain(
      'private-token',
    );
  });
});
