import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole } from '@/lib/auth/roles';
import { reconcileDeliveryCardRefund, submitDeliveryCardRefund } from '@/lib/refunds/delivery-card-refund';

export const runtime = 'nodejs';

const inputSchema = z.object({ action: z.enum(['submit', 'reconcile']) });

export async function POST(request: Request, { params }: { params: Promise<{ confirmationId: string }> }) {
  let admin;
  try {
    admin = await requireRole(['ADMIN']);
  } catch (error) {
    const forbidden = error instanceof Error && error.message === 'Forbidden';
    return NextResponse.json({ error: forbidden ? 'Forbidden' : 'Unauthorized' }, { status: forbidden ? 403 : 401 });
  }
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return NextResponse.json({ error: 'Expected application/json' }, { status: 415 });
  }
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid action' }, { status: 400 });

  const { confirmationId } = await params;
  const result = input.data.action === 'submit'
    ? await submitDeliveryCardRefund(confirmationId, admin.id)
    : await reconcileDeliveryCardRefund(confirmationId);

  const status = {
    disabled: 503,
    unavailable: 409,
    unverified_payment: 422,
    existing_refund: 409,
    needs_reconciliation: 202,
    provider_recorded: 200,
  }[result.outcome];
  return NextResponse.json(result, { status });
}
