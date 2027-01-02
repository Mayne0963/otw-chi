import { deliveryOperationsActive } from '@/lib/delivery-activation';

/** Shown until paid service opens, so nobody takes an estimate or a request for a booking. */
export default function LaunchNotice() {
  if (deliveryOperationsActive()) return null;
  return (
    <p className="mx-auto max-w-2xl rounded-lg border border-otwGold/50 bg-otwGold/10 px-4 py-3 text-center text-sm">
      <strong>OTW is opening soon.</strong> You can get estimates and send requests now. Service is not available yet unless OTW confirms a time and price with you, and nothing is charged here.
    </p>
  );
}
