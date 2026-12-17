export const runtime = 'nodejs';

import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth/roles';

const resolvePayloadSchema = z.object({
  resolution: z.enum(['APPROVED', 'DENIED', 'NEEDS_INFO']),
  notes: z.string().trim().max(5000).optional(),
  refundAmount: z.union([z.number().nonnegative(), z.string()]).optional(),
  expectedUpdatedAt: z.iso.datetime(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ confirmationId: string }> }
) {
  let adminUser: Awaited<ReturnType<typeof requireRole>>;
  try {
    adminUser = await requireRole(['ADMIN']);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unauthorized';
    const status = message === 'Forbidden' ? 403 : 401;
    return NextResponse.json({ error: message }, { status });
  }

  const { confirmationId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = resolvePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 400 });
  }

  const { resolution, notes, expectedUpdatedAt } = parsed.data;
  const amount = parsed.data.refundAmount?.toString();
  const refundAmount = resolution === 'APPROVED' && amount && /^\d{1,10}(\.\d{1,2})?$/.test(amount)
    ? new Prisma.Decimal(amount)
    : null;

  if (resolution === 'NEEDS_INFO' && !notes) {
    return NextResponse.json({ error: 'Provide notes for the information request.' }, { status: 400 });
  }
  if (resolution === 'APPROVED' && (!refundAmount || refundAmount.lte(0))) {
    return NextResponse.json({ error: 'Enter a positive refund amount with no more than two decimal places.' }, { status: 400 });
  }

  const status = resolution === 'APPROVED' ? 'RESOLVED_APPROVED'
    : resolution === 'DENIED' ? 'RESOLVED_DENIED' : 'NEEDS_INFO';
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const confirmation = await tx.orderConfirmation.findUnique({
      where: { id: confirmationId },
      select: {
        id: true,
        deliveryRequestId: true,
        disputeStatus: true,
        totalSnapshot: true,
        updatedAt: true,
        deliveryRequest: { select: { isLocked: true } },
      },
    });
    if (!confirmation) return { error: 'Order confirmation not found', status: 404 } as const;
    if (confirmation.disputeStatus !== 'OPEN' && confirmation.disputeStatus !== 'NEEDS_INFO') {
      return { error: 'This dispute is no longer open for review.', status: 409 } as const;
    }
    const stale = { error: 'The dispute changed. Refresh the page and review the current evidence.', status: 409 } as const;
    if (confirmation.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) return stale;
    if (refundAmount && (!confirmation.totalSnapshot || refundAmount.gt(confirmation.totalSnapshot))) {
      return { error: 'The approved amount must be within the recorded order total.', status: 422 } as const;
    }

    const now = new Date(Math.max(Date.now(), confirmation.updatedAt.getTime() + 1));
    const updated = await tx.orderConfirmation.updateMany({
      where: { id: confirmationId, updatedAt: confirmation.updatedAt, disputeStatus: confirmation.disputeStatus },
      data: {
        disputeStatus: status,
        resolutionNotes: notes || null,
        refundAmount,
        resolvedAt: resolution === 'NEEDS_INFO' ? null : now,
        resolvedByUserId: resolution === 'NEEDS_INFO' ? null : adminUser.id,
        updatedAt: now,
      },
    });
    if (!updated.count) return stale;

    await tx.auditLog.create({
      data: {
        user: { connect: { id: adminUser.id } },
        orderConfirmation: { connect: { id: confirmationId } },
        action: resolution === 'NEEDS_INFO' ? 'DISPUTE_INFO_REQUESTED' : 'DISPUTE_RESOLVED',
        details: { reviewedVersion: expectedUpdatedAt, deliveryRequestId: confirmation.deliveryRequestId },
        previousState: { disputeStatus: confirmation.disputeStatus },
        newState: { disputeStatus: status, approvedAmount: refundAmount?.toFixed(2) ?? null },
      },
    });
    return { confirmationId, requestLocked: confirmation.deliveryRequest.isLocked };
  }, { isolationLevel: 'ReadCommitted' });

  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, ...result, disputeStatus: status });
}
