'use server';

import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/roles';
import { releaseBusinessMembershipInvoice } from '@/lib/business-membership-invoice-delivery';

export async function releaseBusinessMembershipInvoiceAction(requestId: string, resume: boolean) {
  const admin = await requireRole(['ADMIN']);
  const result = await releaseBusinessMembershipInvoice(requestId, admin.id, resume);
  redirect(`/admin/memberships/agreements/${encodeURIComponent(requestId)}?result=invoice-${result}`);
}
