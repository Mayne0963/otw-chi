# Customer journey tests

| Journey | Evidence | Open coverage |
|---|---|---|
| Public discovery, pricing, order and sign-in | Production route rendering in the [website audit](WEBSITE_FUNCTIONAL_AUDIT.md). The live membership API returned nine records after release. | FAQ and comparison release, interaction and conversion coverage. |
| Registration and sign-in | Earlier isolated Preview 4b16d8c verified synthetic signup, session restoration, wrong-password denial, sign-in, sign-out and admin denial. See EXECUTION.md. | Current hosted signup, expiry and controlled password reset delivery. |
| Quote, scheduled booking, payment and confirmation | Booking-road and delivery-payment PostgreSQL integration suites exercise normal API paths and retries with simulated providers. | Current hosted browser journey through test payment, receipt and feedback. |
| Recurrence, credits and billing | Local recurring, member booking and signed Stripe fixtures cover occurrence dates, quote binding and known credit transitions. | Hosted renewals, refunds and plan changes. |
| Inactive specialty services | Earlier isolated evidence verified preliminary commute and roadside intake without an operational order or payment. | Separate concierge, courtesy and workforce journeys. |
