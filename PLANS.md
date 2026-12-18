# Ordered gates

Priority Zero is open. Complete dependency stabilization before dependent milestones. Verify frozen installs, full and production audit paths, auth lifecycle and isolated staging. Keep the seven milestone gates below.
Each stage depends on the prior gate. Continue independent investigation during blockers. Record failed validations until resolved.
1. Map history, workflows, architecture and data flows. Inspect role boundaries, privacy, dependencies, restrictions, mobile, accessibility, performance, cost and deployment. Repair baseline. Require frozen install, security review, lint, static types, units, isolated migration replay with no schema drift and production build. Record manual findings and priorities.
2. Connect server quotes to booking, scheduling, recurrence and settlement. Test complete road legs, wait and handling, configurable vehicle cost components, labor, overhead, processing and margin without double counting. Persist inputs and versions. Verify retries, webhook recovery, memberships, contracts, invoices, credits and refunds against test ledgers.
3. Connect landing pages, SEO, calculators, registration and lead qualification to proposals and lifecycle communications. Exercise every trigger in CAPABILITIES with simulated time, consent changes, duplicate events and provider outages.
4. Deliver Logistics and Concierge. Exercise multi-stop consolidation, service windows, dispatch concurrency, proof and exceptions with simulated drivers.
5. Deliver Courtesy, Workforce and Fleet. Exercise shared capacity, shift changes, compliance expiry, assignment conflicts and maintenance downtime with synthetic records.
6. Integrate Command and independent service switches. Reconcile every measure against fixtures, test role restrictions and audit changes. Show insufficient data where recommendations lack evidence.
7. Run all GOALS journeys on isolated staging. Verify authorization, payment, communication, migration, browser, accessibility, mobile, performance and failure recovery. Rehearse rollback, document operating procedures and open reviewed release PR. No automatic production promotion.

Priority Zero Stripe regression acceptance — replay creation, updates, deletion, checkout and payment after cancellation and replacement. Preserve the replacement subscription, keep canceled IDs terminal, record genuine invoice collections exactly once and grant no additional credits from obsolete events.

Billing sync acceptance — stale paid sessions must not revive a canceled ID even on a previously unseen invoice. Refresh must reject ambiguous subscriptions, preserve concurrent cancellations and select the live plan over unrelated canceled records.

Before staging smoke tests, resolve the URL to its Vercel deployment and confirm Preview, the expected Git SHA and isolated provider bindings. Use the deployment-specific protected URL if the branch alias points elsewhere. Production release requires a reviewed release branch and explicit owner authorization.

Before promoting a pricing recovery release, verify the candidate database endpoint and required public tables with the read-only verifier in docs/pricing-incident-recovery.md. Verify rendered HTML in addition to status codes.

For passenger and roadside activation, verify all booking paths, existing-order payment behavior and dispatch enforce each program control. Exercise lead capture without charges, operational records, confirmed fares or dispatch. Activate only after explicit owner authorization.

Command financial reporting acceptance — prove collected amounts against provider payment evidence, reconcile refunds by stable provider reference, and keep signed contracts, forecasts, billed charges and completed delivery estimates distinct. Test repeated and partial refunds, reporting windows, currency and external payment coverage before showing a consolidated collection or profit total.

Dispute review acceptance — require administrator authorization and the reviewed evidence version. Bound any recorded approval by the server-calculated order total, retain actor and outcome in the existing audit history, and reject stale or terminal edits across admin review, customer resubmission and item confirmation. Verify exactly one decision on concurrent reviews. Approval records an internal decision. Card settlement requires separate provider controls and evidence.

Card refund submission acceptance — an authenticated administrator can submit one audited delivery dispute approval to one verified, captured platform card charge. Enforce the approved amount, owner, currency, provider mode and remaining refundable balance. Reserve before writing to Stripe and use a stable idempotency key. Verify that concurrent calls submit once, activation defaults off, historical or ambiguous payments are rejected, and a lost response is reconciled through Stripe reads. Require explicit authorization for live activation.

Business invoice draft acceptance — a reviewed request may reserve one fixed-price workflow. Enforce role and an independent Stripe draft control, serialize manual and Stripe starts, isolate the Stripe customer by request, exclude unrelated pending items, and verify amount, currency and draft state. Recover a partial provider operation using stable per-step keys within the documented retention window. Agreement acceptance, finalized delivery and paid reconciliation are separate release gates.

Business agreement acceptance — publish approved terms against an account-owned business request with a prepared billing workflow. Freeze each version, use catalog rates for fixed plans, require a priced and bounded scope for custom plans, and retain the author, signer, timestamps and digest. The owning account can accept only the latest active version. Verify supersession, withdrawal, expiry, concurrent decisions and cross-account denial. Test and live acceptance stay separate. Acceptance creates no payment or service activation.

Business invoice delivery acceptance — an authorized administrator may release only the verified Stripe draft tied to an accepted agreement in the same environment. Match owner, price, currency, customer, request and provider mode. Reserve before finalizing and recover uncertain results with the same invoice and idempotency key. Deliver the hosted invoice through the owning account without automatic collection or outbound email. Verify anonymous and cross-account denial, changed totals, duplicate release and provider recovery. Payment settlement and recurring billing are separate gates.
