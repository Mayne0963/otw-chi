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
