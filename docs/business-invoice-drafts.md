# Business membership invoice drafts

In Admin → Memberships, review the business invoice request before preparing a billing workflow. Business Core and Business Pro can create a Stripe draft using their configured fixed prices. OTW TRUE retains its starting price and Enterprise retains custom pricing. Those requests require reviewed terms before a fixed invoice amount can be determined.

Draft preparation defaults off. Turn on OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE only for the reviewed environment. Synthetic Preview requires OTW_STAGING_BUSINESS_STRIPE_DRAFTS, test credentials and a future OTW_STAGING_STRIPE_VALID_UNTIL. Leave live preparation disabled until explicitly authorized. When validating in Stripe, match the draft's request ID, plan, currency, customer and single line amount to the admin record. Drafts have auto-advance disabled and exclude other pending invoice items. A verified draft has no payment or membership activation.

## Recovering a pending draft

A pending workflow blocks both a second Stripe start and a competing manual workflow. Resume Stripe Draft can recover a partial result for 23 hours from the original start using the same provider account and per-step keys. Changing the Stripe account during a pending workflow requires reconciliation before another attempt. Compare the existing provider draft and invoice items with the request. After the retry window, review Stripe's request history and reconcile by request ID before taking a separate billing action.

To roll back, disable draft preparation and keep the request state and provider reference. Use a release that preserves existing reservations or disable its invoice actions during rollback. Keep the earlier finalized invoice references available for reconciliation. Agreement acceptance, authorized invoice delivery and payment settlement remain separate release gates.
