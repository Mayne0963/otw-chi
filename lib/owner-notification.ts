import 'server-only';
import { sendTransactionalEmail } from '@/lib/email/transactional';

export type NotificationField = [label: string, value: string | number | null | undefined];

export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function formatIndianaTime(value: Date) {
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Indiana/Indianapolis',
  }).format(value) + ' (Fort Wayne time)';
}

export function renderEmail(fields: NotificationField[], intro?: string) {
  const rows = fields.flatMap(([label, value]) => {
    const text = value === null || value === undefined ? '' : String(value).trim();
    return text ? [[label, text] as const] : [];
  });
  return {
    text: [...(intro ? [intro, ''] : []), ...rows.map(([label, value]) => `${label}: ${value}`)].join('\n'),
    html: (intro ? `<p>${escapeHtml(intro)}</p>` : '') + rows.map(([label, value]) =>
      `<p style="white-space:pre-wrap"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`).join(''),
  };
}

export type OwnerNotificationResult = 'SENT' | 'FAILED' | 'UNCONFIGURED';

/** Emails the OTW inbox. Never throws: the business record is already saved. */
export async function notifyOwner(input: {
  key: string; subject: string; fields: NotificationField[]; replyTo?: string | null;
}): Promise<OwnerNotificationResult> {
  const toEmail = process.env.CONTACT_NOTIFICATION_EMAIL?.trim();
  if (!toEmail) {
    console.warn('[owner-notification] CONTACT_NOTIFICATION_EMAIL is not set.', input.key);
    return 'UNCONFIGURED';
  }
  try {
    await sendTransactionalEmail({
      toEmail, subject: input.subject, ...renderEmail(input.fields),
      replyTo: input.replyTo ?? undefined, idempotencyKey: input.key,
    });
    return 'SENT';
  } catch (error) {
    console.error('[owner-notification] failed', input.key, error instanceof Error ? error.message : 'unknown');
    return 'FAILED';
  }
}
