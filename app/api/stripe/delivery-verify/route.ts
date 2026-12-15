import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';
import { getPrisma } from '@/lib/db';
import { getStripe } from '@/lib/stripe';
import { DeliveryCheckoutMismatch, settleDeliveryCheckout } from '@/lib/delivery-checkout';
import { sendZapierWebhook } from '@/lib/services/zapier';

export const runtime = 'nodejs';

const input = z.object({ sessionId: z.string().min(1), requestId: z.string().min(1) }).strict();

export async function POST(req: Request) {
  try {
    const neonAuthId = extractNeonAuthUserId(await getNeonSession());
    if (!neonAuthId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const { requestId, sessionId } = parsed.data;
    const db = getPrisma();
    const user = await db.user.findUnique({ where: { neonAuthId }, select: { id: true, role: true } });
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const order = await db.deliveryRequest.findFirst({
      where: {
        id: requestId,
        deliveryCheckoutSessionId: sessionId,
        ...(user.role === 'ADMIN' ? {} : { userId: user.id }),
      },
      select: { id: true },
    });
    if (!order) return NextResponse.json({ paid: false }, { status: 404 });

    // Existing payments still reconcile when new sales are paused.
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.id !== sessionId || session.payment_status === 'unpaid') {
      return NextResponse.json({ paid: false });
    }
    const notification = await db.$transaction((tx) => settleDeliveryCheckout(tx, session, requestId), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    if (notification) {
      await sendZapierWebhook('payment_received', notification).catch(() => {
        console.error('Post-commit payment notification failed');
      });
    }
    return NextResponse.json({ paid: true, synced: true, requestId });
  } catch (error) {
    if (error instanceof DeliveryCheckoutMismatch) return NextResponse.json({ paid: false }, { status: 409 });
    return NextResponse.json({ error: 'Payment verification unavailable' }, { status: 503 });
  }
}
