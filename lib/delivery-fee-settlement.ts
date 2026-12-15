export function resolveInitialDeliveryFeePaid(params: {
  deliveryFeeCents: number;
  deliveryFeePaid?: boolean;
  payWithMiles: boolean;
  consumedOtwTrueBenefit: boolean;
}) {
  if (params.consumedOtwTrueBenefit) {
    return true;
  }

  if (typeof params.deliveryFeePaid === 'boolean') {
    return params.deliveryFeePaid;
  }

  if (params.payWithMiles) {
    return true;
  }

  return params.deliveryFeeCents <= 0;
}

export function resolveDeliveryFeeMilesRequired(params: {
  serviceMilesFinal: number | null;
  deliveryFeeCents: number | null;
  overageRateCentsPerMile: number | null;
}) {
  const milesFromQuote = Number.isFinite(params.serviceMilesFinal)
    ? Math.max(0, Math.round(Number(params.serviceMilesFinal)))
    : 0;
  if (milesFromQuote > 0) {
    return milesFromQuote;
  }

  const deliveryFeeCents = Number.isFinite(params.deliveryFeeCents)
    ? Math.max(0, Math.round(Number(params.deliveryFeeCents)))
    : 0;
  const rateCentsPerMile = Number.isFinite(params.overageRateCentsPerMile)
    ? Math.max(1, Math.round(Number(params.overageRateCentsPerMile)))
    : 0;

  if (deliveryFeeCents <= 0 || rateCentsPerMile <= 0) {
    return 0;
  }

  return Math.max(1, Math.ceil(deliveryFeeCents / rateCentsPerMile));
}
