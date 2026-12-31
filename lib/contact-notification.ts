import 'server-only';
import { sendTransactionalEmail } from '@/lib/email/transactional';

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Emails the OTW inbox about a saved contact message. Never throws: the message
 * is already stored, so a mail failure must not show the customer an error.
 */
export async function notifyContactMessage(input: { id: string; email: string; message: string }) {
  const toEmail = process.env.CONTACT_NOTIFICATION_EMAIL?.trim();
  if (!toEmail) {
    console.warn('[contact] CONTACT_NOTIFICATION_EMAIL is not set; no notification sent.');
    return false;
  }

  try {
    await sendTransactionalEmail({
      toEmail,
      replyTo: input.email,
      subject: 'New OTW contact message',
      text: `From: ${input.email}\n\n${input.message}`,
      html: `<p><strong>From:</strong> ${escapeHtml(input.email)}</p><p style="white-space:pre-wrap">${escapeHtml(input.message)}</p>`,
      idempotencyKey: `contact-${input.id}`,
    });
    return true;
  } catch (error) {
    console.error('[contact] notification failed', error);
    return false;
  }
}
