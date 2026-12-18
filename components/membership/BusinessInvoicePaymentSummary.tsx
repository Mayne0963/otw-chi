const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function BusinessInvoicePaymentSummary({ providerPaidCents, verifiedCents, reconciledAt }: {
  providerPaidCents: number;
  verifiedCents: number;
  reconciledAt: Date | null;
}) {
  if (!reconciledAt) return <p className="text-sm text-white/70">Payment reconciliation pending.</p>;
  return (
    <dl className="space-y-1 text-sm text-white/80">
      <div className="flex flex-wrap gap-x-2">
        <dt>Stripe-verified gross receipts</dt>
        <dd>{usd.format(verifiedCents / 100)}</dd>
      </div>
      {providerPaidCents !== verifiedCents && (
        <div className="flex flex-wrap gap-x-2">
          <dt>Invoice-reported payments</dt>
          <dd>{usd.format(providerPaidCents / 100)}</dd>
        </div>
      )}
    </dl>
  );
}
