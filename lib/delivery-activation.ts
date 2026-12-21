import { NextResponse } from 'next/server';
import { stagingDeliveryBookingAvailable } from '../scripts/staging-env.mjs';

export function deliveryOperationsActive(): boolean {
  return process.env.OTW_DELIVERY_OPERATIONS_ACTIVE === 'true' && process.env.OTW_SYNTHETIC_STAGING !== 'true';
}

export function deliveryBookingAvailable(): boolean {
  return deliveryOperationsActive() || stagingDeliveryBookingAvailable(process.env);
}

export function deliveryBookingAvailableFor(email: string): boolean {
  return deliveryOperationsActive() ||
    (stagingDeliveryBookingAvailable(process.env) && /^qa-[\w-]+@example\.invalid$/i.test(email));
}

export function restrictedDeliveryProgram(serviceType: string, benefitType?: string | null) {
  if (benefitType === 'ROADSIDE_ASSIST') return 'ROADSIDE';
  if (serviceType === 'RIDE' || benefitType === 'COMMUTE_RIDE') return 'PASSENGER';
  return null;
}

export function deliveryProgramActive(serviceType: string, benefitType?: string | null): boolean {
  const program = restrictedDeliveryProgram(serviceType, benefitType);
  if (program === 'PASSENGER') return process.env.OTW_PASSENGER_OPERATIONS_ACTIVE === 'true';
  if (program === 'ROADSIDE') return process.env.OTW_ROADSIDE_OPERATIONS_ACTIVE === 'true';
  return true;
}

export type DeliveryProgramRequest = { serviceType: string; otwTrueBenefitType?: string | null };

export function deliveryDispatchActive(request: DeliveryProgramRequest): boolean {
  return deliveryOperationsActive() && deliveryProgramActive(request.serviceType, request.otwTrueBenefitType);
}

export const DELIVERY_DISPATCH_INACTIVE = 'Dispatch is not active for this service.';

export function deliveryCollectionActive(request?: DeliveryProgramRequest): boolean {
  return deliveryBookingAvailable() &&
    (!request || deliveryProgramActive(request.serviceType, request.otwTrueBenefitType));
}

export function deliveryPaymentUnavailable(request?: DeliveryProgramRequest) {
  if (deliveryCollectionActive(request)) return null;
  return NextResponse.json(
    { error: 'Delivery payments are not active. No payment has been started.' },
    { status: 503 },
  );
}
