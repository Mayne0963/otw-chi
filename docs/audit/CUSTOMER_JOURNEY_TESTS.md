# Customer journey tests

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
