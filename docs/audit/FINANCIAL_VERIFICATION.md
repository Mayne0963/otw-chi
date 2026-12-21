# Financial verification

Command reports a rolling 30-day interval by receipt and maintenance closure timestamps. Successful USD Stripe receipts with explicit live mode contribute to the gross live subtotal. Test and unclassified mode remain separate. New Stripe receipts record mode. Historical rows without mode require reconciliation. The gross figure precedes fees and refunds.

The Command PostgreSQL test verifies 1,900 live cents, 499 test cents, and 444 unclassified cents across two receipts. Four completed maintenance records reconcile to 4,600 cents across two vehicles, including a zero amount and one missing amount. Canceled, out-of-period, other-currency, failed and unrelated-provider records are excluded where applicable. The summary API denied the unauthorized fixture.

[Road quote evidence](../booking-road-verification.md), [invoice evidence](../business-invoice-drafts.md), and [Stripe recovery](../stripe-webhook-recovery.md) cover adjacent financial components. Actual gross and operating profit, vehicle profitability, historical classification, fees, signed MRR and other vehicle costs require separate reconciliation.

The Command refund reconciliation now includes succeeded USD platform refunds by their Stripe creation date in the same rolling window. It displays live gross receipts, recorded live refunds, and their signed difference. It excludes connected-account, pending, failed and other-currency refunds, and tracks test-mode refunds separately. A refund can refer to an earlier payment and still affect the current period. The synthetic case reconciles 1,900 cents of current receipts and 2,300 cents of recorded refunds to negative 400 cents. This measure requires complete historical ingestion before it can be used as a complete provider settlement statement.

## Planning assumptions and retry consistency

Optional server configuration now supplies strict cost and target margin overrides to preliminary estimates. Every saved calculation retains its resolved assumptions. Isolated PostgreSQL verifies that retrying a lead after configuration changes returns the original saved price and unchanged calculation. Invalid configuration fails before persistence. The unit suite checks unchanged defaults, rejection and exact monetary precision. See [configuration procedure](../profit-planning-assumptions.md).

Hosted bd04323 verified the default snapshot and pending request with zero orders and payments. The route estimate remained unverified. [Hosted evidence](evidence/hosted-planning-defaults-bd04323.json) supports the default path only. Custom overrides, binding price changes, financial administration, actual operating costs and complete profitability remain separate gates.

Hosted 3e2367e reconciles a Core test agreement and one real Stripe test invoice at 69900 cents. Provider mode was false, status open, automatic advancement false and amount paid zero. Local fixture payments, orders and memberships remained zero. This proves in-account invoice availability during authorized testing, not collected revenue. [Evidence](evidence/hosted-business-agreement-invoice-3e2367e.json).

The same fixed business invoice later reached paid in sandbox: 69900 provider-paid cents, one 69900-cent receipt after original signed events and four replays, and 69900 captured cents independently confirmed against its charge and succeeded PaymentIntent. Zero refunds; livemode false throughout. These funds remain synthetic test evidence and must never enter live collected revenue. [Collection](evidence/hosted-invoice-collection-4f31787.json), [independent funding](evidence/hosted-invoice-funding-4f31787.json).
