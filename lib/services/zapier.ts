import { getWebhookUrls, isValidZapierWebhookUrl } from '@/lib/services/zapier-targets';
const ZAPIER_TIMEOUT_MS = 5000;
let loggedMissingWebhookUrl = false;

function createRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `zapier_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeBusinessType(value: string) {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'broskis') return 'broski';
  return normalized;
}

function getOrderSourceLabel(businessType: string) {
  const normalized = normalizeBusinessType(businessType);
  if (normalized === 'otw') return 'OTW';
  if (normalized === 'broski') return 'Broskis';
  return businessType;
}

function buildZapierRecord(eventType: string, payload: Record<string, unknown>) {
  const suppliedRequestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
  const requestId = suppliedRequestId.length > 0 ? suppliedRequestId : createRequestId();

  const suppliedSubmittedAt =
    typeof payload.submittedAt === 'string' ? payload.submittedAt.trim() : '';
  const submittedAt =
    suppliedSubmittedAt.length > 0 ? suppliedSubmittedAt : new Date().toISOString();

  const suppliedBusinessType =
    typeof payload.businessType === 'string' ? payload.businessType.trim() : '';
  const businessType =
    suppliedBusinessType.length > 0 ? normalizeBusinessType(suppliedBusinessType) : undefined;
  const orderSource = businessType ? getOrderSourceLabel(businessType) : undefined;

  const cleaned: Record<string, unknown> = { ...payload };
  delete cleaned.requestId;
  delete cleaned.submittedAt;
  delete cleaned.businessType;
  delete cleaned.orderSource;
  // Guard against callers accidentally passing the legacy envelope keys.
  delete cleaned.event;
  delete cleaned.timestamp;
  delete cleaned.data;

  return {
    event: eventType,
    requestId,
    submittedAt,
    ...(businessType ? { businessType } : {}),
    ...(orderSource ? { orderSource } : {}),
    ...cleaned,
  };
}

export async function sendZapierWebhook(
  eventType: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const webhookUrls = getWebhookUrls();

  if (webhookUrls.length === 0) {
    if (!loggedMissingWebhookUrl) {
      loggedMissingWebhookUrl = true;
      console.error(
        `[ZAPIER] Skipped sending '${eventType}' because ZAPIER_WEBHOOK_URL (or ZAPIER_WEBHOOK_URLS) is not set.`,
      );
    }
    return false;
  }

  const invalidUrls = webhookUrls.filter((url) => !isValidZapierWebhookUrl(url));
  if (invalidUrls.length > 0) {
    console.error('[ZAPIER] Invalid webhook configuration.');
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ZAPIER_TIMEOUT_MS);

  try {
    const body = JSON.stringify(buildZapierRecord(eventType, payload));

    const results = await Promise.allSettled(
      webhookUrls.map(async (webhookUrl) => {
        const response = await fetch(webhookUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
          body,
        });

        return response;
      }),
    );

    let allOk = true;

    for (const result of results) {
      if (result.status === 'rejected') {
        allOk = false;
        console.error(`[ZAPIER] Failed sending webhook for event '${eventType}'.`);
        continue;
      }

      const response = result.value;
      if (response.ok) {
        continue;
      }

      allOk = false;
      console.error(`[ZAPIER] Webhook for '${eventType}' returned ${response.status}.`);
    }

    return allOk;
  } catch {
    console.error(`[ZAPIER] Failed to send webhook for event '${eventType}'.`);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
