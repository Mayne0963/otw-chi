'use server';

import { headers } from 'next/headers';
import { saveContactSubmission } from '@/lib/contact-submission';
import { randomUUID } from 'node:crypto';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { afterResponse } from '@/lib/after-response';
import { deliverLeadNotifications } from '@/lib/lead-notification';
import { notifyContactMessage } from '@/lib/contact-notification';
import { z } from 'zod';

export type ContactState = {
  values?: { email: string; message: string };
  errors?: { email?: string[]; message?: string[] };
  error?: string;
};

export async function submitContactMessage(_previous: ContactState, formData: FormData): Promise<ContactState> {
  const currentUser = await getCurrentUser();

  const sessionId = String(formData.get('otwSessionId') ?? '').trim();
  const payload = {
    email: String(formData.get('email') ?? '').trim(),
    message: String(formData.get('message') ?? '').trim(),
  };
  const parsed = z
    .object({
      email: z.string().email(),
      message: z.string().min(2),
    })
    .safeParse(payload);
  if (!parsed.success) {
    return { values: payload, errors: parsed.error.flatten().fieldErrors };
  }

  const submittedId = formData.get('submissionId');
  const submissionId = submittedId === null ? randomUUID() : submittedId;
  if (!z.string().uuid().safeParse(submissionId).success) {
    return { values: payload, error: 'This submission could not be verified. Refresh the page and try again.' };
  }
  const id = String(submissionId);
  const prisma = getPrisma();
  const dbUserId = currentUser?.id ?? null;

  try {
    const requestHeaders = await headers();
    const source = process.env.VERCEL === '1' ? requestHeaders.get('x-vercel-forwarded-for') : null;
    const saved = await saveContactSubmission(prisma, {
      id, userId: dbUserId, email: parsed.data.email, message: parsed.data.message,
    }, source);
    if (saved === 'conflict') {
      return { values: payload, error: 'This submission has changed. Refresh the page before sending a new message.' };
    }
    if (saved === 'limited') {
      return { values: payload, error: 'Too many messages were sent recently. Please try again in an hour.' };
    }
    if (saved === 'unavailable') {
      return { values: payload, error: 'Contact submission is temporarily unavailable. Please try again later.' };
    }
  } catch {
    return { values: payload, error: 'Your message could not be saved. Please try again.' };
  }

  if (sessionId.length >= 8) {
    const customerProfile = dbUserId
      ? await prisma.customerProfile
          .findUnique({ where: { userId: dbUserId }, select: { id: true } })
          .catch(() => null)
      : null;

    await prisma.otwSiteEvent
      .createMany({
        data: {
          id,
          sessionId,
          userId: dbUserId ?? undefined,
          customerProfileId: customerProfile?.id ?? undefined,
          eventType: 'CONTACT_SUBMITTED',
          page: '/contact',
          metadata: {
            kind: 'contact_message',
          },
        },
        skipDuplicates: true,
      })
      .catch(() => null);
  }

  const lead = await prisma.otwLead
    .createMany({
      data: {
        id,
        name: currentUser?.name?.trim() || undefined,
        email: parsed.data.email,
        interestType: 'GENERAL_CONTACT',
        sourcePage: '/contact',
        message: parsed.data.message,
      },
      skipDuplicates: true,
    })
    .catch(() => null);

  // The live site once saved messages without telling anyone. Keep this notification.
  await afterResponse(() => lead
    ? deliverLeadNotifications(id)
    : notifyContactMessage({ id, ...parsed.data }));

  revalidatePath('/contact');
  redirect('/contact?sent=1');
}
