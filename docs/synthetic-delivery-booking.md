# Synthetic delivery booking and collection

The normal first-party booking and payment paths can be exercised in the dedicated OTW synthetic Preview without activating commercial dispatch. This is an isolated test mode, not a service launch. The default remains planning-only intake while delivery operations are inactive.

Required conditions:

- `VERCEL_ENV=preview`, development branch `otw/customer-acquisition-build-001`, and `OTW_SYNTHETIC_STAGING=true`.
- `OTW_STAGING_DELIVERY_BOOKING=true` and an ISO `OTW_STAGING_DELIVERY_BOOKING_UNTIL` strictly in the future, no more than two hours away. Expiry is checked at each new request's admission; existing provider settlements must still reconcile independently.
- The designated `otw_synthetic_staging` database and `otw_synthetic_runtime` application role, with the existing host/name and unsafe connection-option checks. Independently verify the actual database target and permissions before a hosted run.
- The designated isolated Auth bindings and immutable Vercel Preview hostname. Independently verify provider settings and exact deployment source before testing.
- Configured test Stripe keys, with all external email, Slack, Zapier, partner and Redis integration credentials disabled under the staging guard. Independently inspect the sandbox's webhook destinations before making a test payment.
- Commercial delivery, passenger, roadside and driver-payout controls remain disabled. Dispatch still requires commercial delivery activation and is unavailable in synthetic staging even if that commercial flag is accidentally true.
- Only authenticated customers with `qa-...@example.invalid` application addresses may create test bookings or initiate test payments. Other customers retain the existing planning-only path, and financial endpoints deny them before provider work. Normal resource ownership and administrator checks still apply.

The mode exercises ordinary road-route pricing, signed member quotes, schedule and capacity validation, booking replay protection, card or service-credit settlement and receipt logic. No price, plan benefit or schema change is introduced. First-party request API, server form action, signed-member submit and native draft paths share eligibility; legacy partner intake remains commercially gated. Passenger and roadside requests remain nonoperational. Booking Slack/Zapier notifications are explicitly suppressed, and the existing synthetic email guard remains in force. Email acknowledgments are not verified by an in-account confirmation.

The page shell shows a test notice. Test checkout uses the synthetic customer's application email, a test-specific delivery label and success/cancel URLs derived only from the trusted immutable Vercel hostname. Live configured URLs and caller headers cannot redirect synthetic checkout to production. Existing non-synthetic billing origin behavior is preserved.

Payment pages share server eligibility. During a hold, request history remains visible and unavailable payment links are withheld. Payment confirmation does not promise active dispatch. An existing owner-bound booking retry is resolved before a hold or test-window expiry can turn it into a new planning lead; changed contents under its existing key return 409.

Changing the branch's test settings requires a new immutable Preview to capture the configuration. Do not set the commercial operations flag. Restore the test setting to false after hosted verification; the captured lease independently closes new admission in older test deployments. Do not copy synthetic records or credentials to production. Test URLs already issued by Stripe may remain usable in that sandbox; the admission lease does not claim to revoke external provider objects.

Local coverage includes unsafe branches, roles, URLs, keys, communication settings and expired/overlong leases; normal signed-road pricing and concurrent retries; member and nonmember booking; form and native draft paths; ineligible payment actors; and provider redirect parameters. The complete local unit and disposable PostgreSQL suites passed. Hosted customer booking through real test card entry and provider receipt reconciliation is the next gate, not a result established by these tests.

## Contained hosted journey

Use the existing `scripts/qa/run-browser-auth.mjs` launcher with `OTW_QA_BOOKING_JOURNEY=true`. Its ordinary exact deployment, source SHA, Node runtime, isolated environment and pinned Playwright checks remain required. Run the outer launcher without `vercel env run`; it supplies Preview credentials privately to its child. Do not run the child directly or print its raw diagnostics. The launcher rejects auth-only evidence when a booking journey was requested.

`OTW_QA_VIEWPORT=mobile` (the default) uses 390×844; `desktop` uses 1440×900. Unsupported values fail before browser execution. The same auth assertions apply to both. Desktop uses the visible sidebar logout while mobile opens its visible navigation menu first. Width checks describe the actual recorded viewport; passing those samples does not establish a complete responsive audit.

The optional booking module independently reads the actual database identity and sandbox webhook destinations before creating a customer. After the ordinary registration/login checks, it submits a future scheduled booking through the visible order form, reconciles the server road quote, repeats the saved request and checks that only one booking exists. It opens checkout using the visible payment button and verifies owner, amount, test mode and the exact Preview return URL before entering Stripe's published test card in the hosted form.

Server routing also requires a valid `HERE_API_KEY` and finite `OTW_DISPATCH_BASE_LAT` / `OTW_DISPATCH_BASE_LNG` coordinates. The runner checks configuration presence before account creation; that check alone does not validate the provider credential. Verify provider access separately and label any synthetic base as a test fixture rather than an actual operating base. Missing or unauthorized routing must not be replaced with invented road estimates.

Successful evidence requires return to the same Preview, visible paid-but-inactive-dispatch confirmation, a matching test-mode succeeded PaymentIntent and captured charge, one owner-bound receipt, and two verification replays retaining that same receipt. A one-time payment must not activate a membership or assign a driver. Provider challenges, missing controls, failures and partial runs are failures; API-created payments cannot substitute for browser card-entry evidence. Browser verification alone does not establish unattended webhook delivery. Normal logout is attempted even when a failure leaves the browser on the external checkout origin; independently confirm the synthetic account has no active Auth sessions afterward.
