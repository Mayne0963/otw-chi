# Stripe settlement and recovery

## Before rollout
1. Require a reviewed staging revision, a verified backup restore and separate production approval. Keep sales and dispatch gates off in isolated environments. Configure only sandbox Stripe credentials and a communication sink. Confirm endpoint signing configuration for the exact deployment.
2. Confirm database identity and review Prisma migration history before running any migration. Compare staging to the pre-release schema. Stop on untracked schema changes. Estimate lock time for building the unique index on PaymentTransaction using a representative staging copy.
3. Apply the additive migrations with `pnpm exec prisma migrate deploy` on the approved target before switching application traffic. Run `pnpm exec prisma migrate status` and `pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`. Require no pending migration or drift. The application build includes a separate migration script. Use SKIP_MIGRATIONS=true for builds after explicit migration.
4. Rehearse signed test deliveries for paid membership checkout, invoice renewal, order checkout, delivery intent and overage. Confirm one invoice credit grant, matching cents, correct customer and consistent outstanding balances. Verify asynchronous successes, duplicate deliveries, checkout-to-webhook races and out-of-order cancellations in staging before release. Capture redacted evidence and revision.

## Interpreting records
New event receipts and financial writes commit together. A receipt indicates handler completion, which includes intentionally ignored event types. It does not establish that a payment settled. A failed transaction leaves no new receipt. Use provider delivery history plus application event ID and type to investigate failures. Never log signatures, request bodies or webhook URLs.

A new Stripe payment reference identifies an invoice, payment intent, or a checkout session without a payment intent. Check amount, USD currency, order, customer and provider payment status against the source. Invoice amounts are gross invoice activity. Reconcile refunds, discounts, credits, out-of-band settlement, fees and payout timing separately before reporting cash. A membership invoice uses the unique ledger marker stripe_invoice:<invoice ID>:ROLL_IN and, for a positive grant, ADD_MONTHLY. Reconcile all wallet entries including EXPIRE and spending. Check unlimited plans separately.

## Dispute review

Open Admin → Disputes and verify the order and evidence before recording a decision. For an approval, the amount must be positive, use at most two decimal places and fit within the recorded order total. An unavailable order total blocks amount approval. Administrators can deny the dispute or request more information with notes. If the evidence changes while a decision is pending, refresh and review the new evidence. The decision and audit entry commit together, and resolved disputes retain the original outcome and evidence. A refund approval records an internal decision. Use provider refund evidence to identify money returned to the customer.

## Card refund submission

Delivery card refund submission defaults off. Apply migration 20261218000100_delivery_refund_submission on the reviewed target before enabling OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE. Synthetic Preview also requires OTW_STAGING_STRIPE_REFUNDS, a test-mode key and an unexpired OTW_STAGING_STRIPE_VALID_UNTIL. Enabling on a live deployment requires explicit owner authorization and live key verification. Keep the provider webhook events below subscribed so refund status and balance evidence reach the financial ledger.

In Admin → Disputes, submit a card refund only from a versioned approval with audited evidence. The handler checks that exactly one settled USD checkout or delivery fee matches the order and owner, and that Stripe confirms a captured platform card charge of the same amount. Previous refund activity, manually resolved historical cases, disputed charges and ambiguous payments require separate reconciliation. Coordinate provider dashboard refunds with the application to avoid making parallel decisions for the same charge.

If submission returns an uncertain result, check the state with Check Stripe Refund. It only reads provider evidence and links a matching refund. The local reservation prevents another submission even if Stripe timed out or the response was lost. Missing or multiple matches require review of the charge and Stripe request log. Do not remove reservations or send a replacement refund while the outcome is uncertain. On rollback turn the submit flag off and retain reservations, audit records and the provider ledger.

## Refund evidence

After applying migration 20261217000200_stripe_refund_ledger in the reviewed environment, subscribe the Stripe webhook endpoint to refund.created, refund.updated and refund.failed. Keep its existing charge.refunded subscription for delivery receipt audits. Configure the sandbox endpoint first and verify invalid signatures, distinct partial refunds on one charge, same-event retry, concurrent distinct-event retry and later refund failure. Confirm one row per refund reference and compare the amount, currency and status to Stripe.

StripeRefund keys include account, mode and refund ID. Amounts are stored in minor currency units. Scope queries to the intended account, mode and currency. Use balance transaction references for payout reconciliation and reporting dates. The refund creation timestamp reflects when Stripe created the refund. The ledger contains only events received by this handler. Before publishing any net collections figure, reconcile historical refunds and any gaps against Stripe, cover refunds without a matched payment record, and resolve timing and other adjustment differences. The cumulative charge.refunded receipt audit stays available for delivery investigations.

On rollback keep StripeRefund and record the cutover time. Reconcile missed events by refund ID against Stripe after restoring a compatible handler. Provider replays in production and historical backfills require separate authorization.

## Historical review
Legacy event rows with null processedAt may include failures or successful processing. Legacy transactions have null stripeReference. Count the backlog without disclosing customers.

```sql
SELECT type, count(*) FROM "StripeWebhookEvent"
WHERE "processedAt" IS NULL GROUP BY type ORDER BY type;

SELECT status, count(*) FROM "PaymentTransaction"
WHERE provider = 'STRIPE' AND "stripeReference" IS NULL GROUP BY status;
```

Match historical delivery records to provider objects using order and transaction metadata. Record ambiguous matches and duplicates for separate reconciliation. Do not delete receipts, mark them processed in bulk, or automatically replay historical events. A different event ID for the same pre-migration payment can still need manual reconciliation.

## Recovery and rollback
For invalid signatures check endpoint configuration and signing secret selection. For a processing failure check database availability, configured plans, payment reference, ownership, currency and amounts. After fixing the cause, replay the same event in the sandbox. Confirm no receipt on rollback and exactly one financial effect on recovery. Production replays and financial corrections require authorization.

If the release fails, hold new sales, preserve pending delivery history and roll the application back to the previous approved artifact. Retain the additive schema and index. The older handler can record receipts before failed work, so reconcile the rollback interval before resuming. Do not rely on replaying a settled payment to retry a notification. Payment notifications currently run after commit and require separate delivery tracking and recovery.
