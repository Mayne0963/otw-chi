import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/roles';
import { getOwnBusinessInvoiceUrl } from '@/lib/business-membership-invoice-delivery';

export const runtime = 'nodejs';

const confidential = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

export async function GET(_: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: confidential });
  const { requestId } = await params;
  const url = await getOwnBusinessInvoiceUrl(requestId, user.id);
  if (!url) return NextResponse.json({ error: 'Invoice unavailable' }, { status: 404, headers: confidential });
  return NextResponse.redirect(url, { status: 303, headers: confidential });
}
