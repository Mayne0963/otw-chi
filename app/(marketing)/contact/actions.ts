'use server';

import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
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

  const prisma = getPrisma();
  const dbUserId = currentUser?.id ?? null;

  try {
    await prisma.contactMessage.create({
      data: { userId: dbUserId ?? undefined, email: parsed.data.email, message: parsed.data.message },
    });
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
      .create({
        data: {
          sessionId,
          userId: dbUserId ?? undefined,
          customerProfileId: customerProfile?.id ?? undefined,
          eventType: 'CONTACT_SUBMITTED',
          page: '/contact',
          metadata: {
            kind: 'contact_message',
          },
        },
      })
      .catch(() => null);
  }

  await prisma.otwLead
    .create({
      data: {
        name: currentUser?.name?.trim() || undefined,
        email: parsed.data.email,
        interestType: 'GENERAL_CONTACT',
        sourcePage: '/contact',
        message: parsed.data.message,
      },
      select: { id: true },
    })
    .catch(() => null);

  revalidatePath('/contact');
  redirect('/contact?sent=1');
}
