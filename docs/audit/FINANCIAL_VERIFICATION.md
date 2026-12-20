# Financial verification

Command reports a rolling 30-day interval by receipt and maintenance closure timestamps. Successful USD Stripe receipts with explicit live mode contribute to the gross live subtotal. Test and unclassified mode remain separate. New Stripe receipts record mode. Historical rows without mode require reconciliation. The gross figure precedes fees and refunds.

The Command PostgreSQL test verifies 1,900 live cents, 499 test cents, and 444 unclassified cents across two receipts. Four completed maintenance records reconcile to 4,600 cents across two vehicles, including a zero amount and one missing amount. Canceled, out-of-period, other-currency, failed and unrelated-provider records are excluded where applicable. The summary API denied the unauthorized fixture.

[Road quote evidence](../booking-road-verification.md), [invoice evidence](../business-invoice-drafts.md), and [Stripe recovery](../stripe-webhook-recovery.md) cover adjacent financial components. Actual gross and operating profit, vehicle profitability, historical classification, fees, signed MRR and other vehicle costs require separate reconciliation.
