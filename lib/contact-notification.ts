import 'server-only';
import { notifyOwner } from '@/lib/owner-notification';

/** Fallback for a saved contact message that has no lead record to notify from. */
export async function notifyContactMessage(input: { id: string; email: string; message: string }) {
  return await notifyOwner({
    key: `contact-${input.id}`,
    subject: 'New OTW contact message',
    replyTo: input.email,
    fields: [['From', input.email], ['Message', input.message], ['Reference', input.id]],
  }) === 'SENT';
}
