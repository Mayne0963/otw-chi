# Business membership invoice drafts

In Admin → Memberships, review the business invoice request before preparing a billing workflow. Business Core and Business Pro can create a Stripe draft using their configured fixed prices. OTW TRUE retains its starting price and Enterprise retains custom pricing. Those requests require reviewed terms before a fixed invoice amount can be determined.

Draft preparation defaults off. Turn on OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE only for the reviewed environment. Synthetic Preview requires OTW_STAGING_BUSINESS_STRIPE_DRAFTS, test credentials and a future OTW_STAGING_STRIPE_VALID_UNTIL. Leave live preparation disabled until explicitly authorized. When validating in Stripe, match the draft's request ID, plan, currency, customer and single line amount to the admin record. Drafts have auto-advance disabled and exclude other pending invoice items. A verified draft has no payment or membership activation.

## Recovering a pending draft

A pending workflow blocks both a second Stripe start and a competing manual workflow. Resume Stripe Draft can recover a partial result for 23 hours from the original start using the same provider account and per-step keys. Changing the Stripe account during a pending workflow requires reconciliation before another attempt. Compare the existing provider draft and invoice items with the request. After the retry window, review Stripe's request history and reconcile by request ID before taking a separate billing action.

To roll back, disable draft preparation and keep the request state and provider reference. Use a release that preserves existing reservations or disable its invoice actions during rollback. Keep the earlier finalized invoice references available for reconciliation. Agreement acceptance, authorized invoice delivery and payment settlement remain separate release gates.

## Agreement publication and acceptance

Open Business agreement on an account-owned request with a prepared Stripe draft or recorded manual invoice workflow. Publish the approved terms with a stated term and offer expiry. Fixed plans use the configured monthly amount. Custom terms require a monthly amount and an explicit monthly service limit. The service stores the text, business, account, price and expiry in each version and records a digest of those terms.

The owning account opens Membership → Business agreements to review the current version, enter an authorized signer's name and affirm acceptance. Publishing another version or withdrawing the offer makes the previous offer unavailable for acceptance. An accepted agreement retains its original evidence. Staff can review previous versions and withdraw an unaccepted offer. The application records acceptance without sending an invoice, activating service or moving money.

Apply migration 20261218000200_business_membership_agreements to the reviewed target. Agreement activity defaults off through OTW_BUSINESS_AGREEMENTS_ACTIVE. Nonproduction also requires OTW_STAGING_BUSINESS_AGREEMENTS, and those records are marked test. Keep these controls off for live use until the owner authorizes agreement publication. Invoice delivery still requires its own workflow. Disable new acceptance on rollback and retain the agreement records.

## Delivering a verified invoice

Once the account owner has accepted the agreement, a staff member can release its verified Stripe draft to the membership portal. Invoice release defaults off through OTW_BUSINESS_INVOICE_DELIVERY_ACTIVE. Nonproduction requires OTW_STAGING_BUSINESS_INVOICE_DELIVERY, sandbox credentials and an unexpired OTW_STAGING_STRIPE_VALID_UNTIL. Apply migration 20261218000300_business_membership_invoice_delivery to the reviewed database before enabling release. Live release requires owner authorization.

The release matches the accepted amount, plan, owner, Stripe customer and request to the draft. Stripe finalization uses auto-advance disabled. OTW does not send an invoice email from this action. In Membership → Business agreements, the owning account can open the Stripe-hosted invoice. OTW looks up the provider URL when requested and does not store it. Treat Stripe's hosted invoice URL as a payment link and keep it within the customer's authorized workflow.

If finalization has an uncertain result, inspect the same invoice and use Resume invoice release. A matching finalized invoice can be linked through a read even after the retry window. A draft can be finalized through resume only while the original 23-hour idempotency window is open. For a changed total or provider identity, reconcile the existing draft and agreement before any further action. Avoid editing a reserved draft in Stripe while release is in progress.

Disable new release during rollback and retain the delivery record, agreement and provider invoice reference. Release records the availability of an invoice. Stripe payment reconciliation, membership activation and recurring collection are independent workflows.

## Payment reconciliation

After applying migration 20261218000400_business_invoice_reconciliation, subscribe the signed Stripe webhook endpoint to invoice_payment.paid as well as invoice.paid and invoice.payment_succeeded. The first event captures partial payments. The webhook retrieves Invoice Payments using the API version pinned for reconciliation, leaving the application's legacy Stripe API calls on their existing version.

For a released invoice, the customer and admin agreement views show verified Stripe gross receipts and, when different, the paid amount reported by the invoice. Each funded allocation is identified by its Stripe invoice payment reference and linked to its funding intent or charge. Out-of-band records contribute only to the provider-reported amount. Use Stripe's balance records to reconcile fees, refunds, cash timing and payouts. The reconciliation path does not activate memberships, contact customers or initiate payment.

For replay, inspect the signed event, local delivery, accepted agreement, invoice and allocated payment source. Provider failures or conflicting references leave the event uncommitted so the same event can retry. Review legacy invoices and previously processed webhook events separately before relying on complete historical totals.

## Country preservation

Provider customer creation now uses the existing business country catalog for both ISO codes and legacy display labels. Previously only the legacy United States label was translated, dropping current US values and other supported countries. OTHER remains unspecified. For an interrupted draft begun before this correction, inspect the existing customer and Stripe idempotency history before resuming, because changed creation parameters can conflict with an earlier key. Do not bypass the conflict with a new key or duplicate invoice.

The first real hosted draft test verified sandbox mode, amount and disabled automatic advancement, and exposed the missing country. Agreement and release verification paused at a browser selector ambiguity before publication. The corrected country path requires a new hosted verification.

Automatic invoice advancement remains disabled during preparation and finalization. Stripe documents that this disables automatic invoice emails and reminders in its [advancement feature comparison](https://docs.stripe.com/invoicing/integration/automatic-advancement-collection). The application does not call the invoice email-send operation in this path.
