'use server';

import { redirect } from 'next/navigation';
import { getCurrentUser, requireRole } from '@/lib/auth/roles';
import { acceptBusinessAgreement, publishBusinessAgreement, withdrawBusinessAgreement } from '@/lib/business-membership-agreement';

export async function publishBusinessAgreementAction(requestId: string, form: FormData) {
  const admin = await requireRole(['ADMIN']);
  const result = await publishBusinessAgreement(requestId, admin.id, Object.fromEntries(form));
  redirect(`/admin/memberships/agreements/${encodeURIComponent(requestId)}?result=${result}`);
}

export async function withdrawBusinessAgreementAction(requestId: string, digest: string) {
  const admin = await requireRole(['ADMIN']);
  const result = await withdrawBusinessAgreement(requestId, admin.id, digest);
  redirect(`/admin/memberships/agreements/${encodeURIComponent(requestId)}?result=${result}`);
}

export async function acceptBusinessAgreementAction(requestId: string, form: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  const result = await acceptBusinessAgreement(requestId, user.id, Object.fromEntries(form));
  redirect(`/membership/agreements?result=${result}`);
}
