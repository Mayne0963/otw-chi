import { NextResponse } from 'next/server';

export function deliveryPaymentUnavailable() {
  if (process.env.OTW_DELIVERY_OPERATIONS_ACTIVE === 'true') return null;
  return NextResponse.json(
    { error: 'Delivery payments are not active. No payment has been started.' },
    { status: 503 },
  );
}
