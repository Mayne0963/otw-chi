import { NextResponse } from 'next/server';

export function deliveryOperationsActive(): boolean {
  return process.env.OTW_DELIVERY_OPERATIONS_ACTIVE === 'true';
}

export function deliveryPaymentUnavailable() {
  if (deliveryOperationsActive()) return null;
  return NextResponse.json(
    { error: 'Delivery payments are not active. No payment has been started.' },
    { status: 503 },
  );
}
