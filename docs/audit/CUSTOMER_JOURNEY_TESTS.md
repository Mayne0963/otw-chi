# Customer journey tests

Latest 4adafce synthetic booking attempts did not complete. Two runs passed the authentication/login prefix, then booking was denied before persistence; the diagnostic response was HTTP 503 because the isolated Preview has no server HERE key or dispatch-base configuration. The local key returned HTTP 401. Three scoped synthetic accounts have no bookings, leads, payments, memberships or active Auth sessions. The optional harness and default-off core are separate from successful hosted card-entry evidence. See [source reconciliation](evidence/synthetic-booking-4adafce-reconciliation.json). One earlier wrong-password assertion failed without an HTTP-status checkpoint and remains unexplained, not silently discarded.

## Desktop password journey on 7f49b68

The contained launcher completed all 27 checks at 1440×900 on immutable Preview dpl_EaCeJ8cHoXYuhzwpovwTsgJbPxSw. All four GitHub workflows passed. Public pricing, comparison and FAQ render; native disclosure keyboard control, sampled contrast and viewport width passed. Registration created a CUSTOMER, reload retained the session, the admin API returned 403, visible desktop sidebar logout cleared the session, an incorrect password returned 401 without a session, and the correct password restored the owner. Final visible logout and teardown completed successfully. Independent scoped source reads confirm no bookings, payments, leads or memberships and zero active Auth sessions. See [desktop browser outcomes](evidence/hosted-desktop-auth-7f49b68.json). Recovery delivery, provider expiry, additional roles and complete site/device coverage remain open.

The same candidate subsequently completed the same 27 assertions at 390×844 with mobile menu logout: [completed mobile run](evidence/hosted-mobile-auth-7f49b68.json). A prior mobile repeat timed out during teardown and was rejected despite reaching all assertions; retain its [failed envelope](evidence/hosted-mobile-auth-7f49b68-timeout.json). Independent reconciliation found zero active Auth sessions and zero business/financial records for all three fixtures. See [source and cleanup evidence](evidence/responsive-auth-7f49b68-reconciliation.json). The intermittent tooling timeout remains unexplained; the successful retry does not erase it.

| Journey | Evidence | Open coverage |
|---|---|---|
| Public discovery, pricing, order and sign-in | Production route rendering in the [website audit](WEBSITE_FUNCTIONAL_AUDIT.md). The live membership API returned nine records after release. | FAQ and comparison release, interaction and conversion coverage. |
| Registration and sign-in | Earlier isolated Preview 4b16d8c verified synthetic signup, session restoration, wrong-password denial, sign-in, sign-out and admin denial. See EXECUTION.md. | Current hosted signup, expiry and controlled password reset delivery. |
| Quote, scheduled booking, payment and confirmation | Booking-road and delivery-payment PostgreSQL integration suites exercise normal API paths and retries with simulated providers. | Current hosted browser journey through test payment, receipt and feedback. |
| Recurrence, credits and billing | Local recurring, member booking and signed Stripe fixtures cover occurrence dates, quote binding and known credit transitions. | Hosted renewals, refunds and plan changes. |
| Inactive specialty services | Earlier isolated evidence verified preliminary commute and roadside intake without an operational order or payment. | Separate concierge, courtesy and workforce journeys. |

## Hosted contact journey on OTW staging

Candidate d47abcd on dpl_Crxpu6Gu8Z5q9xNpBcedM9JXoKMG used the new isolated OTW database and restricted runtime role. The rendered server action accepted two concurrent repeats with HTTP 303 and stored exactly one message and one lead. Five new messages from a second synthetic email were accepted, the sixth returned quota feedback, and a saved submission remained replayable at quota. Database checks confirmed five quota messages and five quota leads. Orders and payments remained zero.

[Replay responses](evidence/hosted-contact-replay-d47abcd.json) and [quota responses](evidence/hosted-contact-quota-d47abcd.json) support this specific hosted contact path. Complete authenticated customer and business journeys remain open.

## Current hosted account and qualified-request checks

Preview 0d733af at dpl_3Lo2QigQNFz2q75DMvmLxNLUdwqX used the isolated OTW application database and the existing isolated Auth tenant. Verification used the normal app HTTP routes and temporary session cookies. A password signup provisioned a CUSTOMER and CustomerProfile. The customer received 403 at the admin summary API. Logout cleared session state. A wrong password received 401 and created no session. Correct login restored the customer identity, and the run ended with logout.

A second synthetic account completed the same flow and submitted a weekly passenger request while that service was inactive. The API returned a preliminary lead, null price and no payment requirement. The retry reused its ID. The application database confirmed one pending lead with zero orders, payments and credit wallets. [Auth evidence](evidence/hosted-auth-0d733af.json) and [authenticated request evidence](evidence/hosted-auth-request-0d733af.json) contain only check names and HTTP outcomes.

The isolated Auth tenant had signup verification emails and webhooks disabled. Only the immutable Preview origin was added to its allowlist. Passwords and cookie jars were temporary. UI interaction, session expiry, controlled recovery delivery and active payment remain independent acceptance gates.

## Hosted mobile browser registration and sign-in

Chrome at 390 by 844 completed the visible signup flow on immutable Preview 0d733af. The resulting customer session survived reload and the admin summary API returned 403. The mobile Menu and Logout controls cleared the session. The visible Login form rejected a wrong password without creating a session, then accepted the correct password. Final logout cleared the session again.

[Browser outcomes](evidence/hosted-browser-auth-0d733af.json) and [customer dashboard screenshot](evidence/hosted-browser-customer-dashboard-0d733af.png) document the completed run. Access used a short-lived Vercel credential restricted to the exact Preview origin. Credentials and cookie state were excluded from evidence. This updates the earlier HTTP-only scope for signup, login and logout. Session expiration, recovery delivery and provider payment remain unverified.

## Booking confirmation notification repair

Hosted mobile Chrome on immutable Preview 0d733af selected real Fort Wayne address suggestions, STORE service, scheduled timing and weekly frequency. The API returned HTTP 201 with leadOnly true and both payment flags false. Read-only evidence in OTW otw_synthetic_staging confirmed one PENDING_CONFIRMATION weekly lead with a scheduled date, unverified preliminary estimate, zero operational orders and zero payments. No customer estimate display was verified.

The visible confirmation check failed. Root layout never rendered the existing Toaster, so useToast notifications were invisible across the application. Mounted the existing Toaster once in the persistent root layout. A local mobile Chrome fixture exercised the same booking message and navigation to home, with unreachable database credentials. The title and explicit no-payment description remained visible after navigation. TypeScript and scoped ESLint passed against the committed pinned dependency graph. Fixture code stayed outside the repository. Hosted verification of this correction follows its Preview deployment. Production remains unchanged.

## Hosted notification correction verified

Immutable Preview 2c142b8 at dpl_BMPzmXtSHpk6Y88zzS46Q7YXxhXv reached READY. All four GitHub workflows passed. Mobile Chrome completed visible registration, CUSTOMER session, provider address selection, scheduled weekly STORE submission, HTTP 201 lead-only response, explicit no-payment response flags, visible Booking request received and No payment has been taken text, then home navigation. Read-only OTW synthetic database evidence confirmed exactly one pending scheduled weekly lead and zero operational orders or payment transactions. Eight browser checks passed. Evidence is docs/audit/evidence/hosted-booking-2c142b8.json. The correction is staging verified. Production deployment and commercial activation were unchanged. Active-service payment, recovery, expiry, business and driver journeys remain separate open gates.

## Current Node 22 mobile password journey

Immutable Preview cc8dea3 passed 27 checked-in browser assertions, then passed them again through the repository's contained launcher with a fresh run ID. Coverage includes public pricing/comparison/FAQ, signup, reload persistence, wrong-password rejection, correct login, logout invalidation, anonymous dashboard denial and customer denial at the admin API. Both synthetic accounts have one default CUSTOMER profile, no service or financial records and zero active Auth sessions after logout. [Browser evidence](evidence/hosted-faq-auth-cc8dea3.json), [launcher repeat](evidence/hosted-faq-auth-launcher-cc8dea3.json), [source reconciliation](evidence/faq-auth-source-reconciliation-cc8dea3.json). Recovery delivery, elapsed expiry, additional roles and desktop coverage remain independent gates.
