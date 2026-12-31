# OTW execution state

Read this first on resume. EXECUTION.md holds older detailed evidence. Last updated 2026-12-31.

## Branches
- Production deploys from `main`. Development is `otw/customer-acquisition-build-001`.
- `main` (PRs 4, 5 and 6, live at 7d379d8) is merged into development.
- Development carries unreleased migrations, so it is not deployable as a hotfix.

## Completed and verified locally
- Every inquiry is saved first, then emailed to `CONTACT_NOTIFICATION_EMAIL`: contact, partnership, membership, business invoice request, and `/order` requests in lead-only mode. Outcome is stored in `OtwLead.metadata.notification`; the daily `/api/cron/booking-acknowledgements` job retries failures for 7 days. Requires `CRON_SECRET`.
- Direct owner emails (no automatic retry, record stays in admin): support tickets, driver applications, new operational bookings.
- Public lead form: submission ID replay, 10-minute repeat detection, 5 per person and 20 per address hourly limits, hidden field, reference shown on success.
- Customer receipts, booking confirmation (on driver assignment) and cancellation emails. They stay off until `FROM_EMAIL` is a verified, non-resend.dev address.
- `/order` accepts nonbinding ride requests with an optional return trip. Passenger operations stay inactive.
- Admin analytics shows request details, email-alert status and follow-up for the latest 100 leads.
- Audit: high 6 to 0. Overrides: domutils 4.1.2 (major, exercised through html-to-text), mysql2 3.27.0, js-yaml 4.3.3; ws 8.23.4.
- 257 unit and 188 PostgreSQL integration tests passed. `tests/contact.integration.ts` fails if the contact notification is removed again.

## Decisions
- Visitor text is never repeated in customer receipts: the address is unverified.
- A return trip on an operational booking is rejected, not dropped.
- Prices, memberships, live payments and activation flags are unchanged.

## Open before paid operations
- Customer tariff needs an owner pricing decision. The financial calibration is complete and held privately by the owner; keep costs and minimum prices out of this public repository.
- Membership mileage allowances need an owner decision before sales are activated. `advanceDiscountMax: 0` is treated as no cap, not no discount, in `lib/service-miles.ts`.
- `OTW_SCHEDULED_CONCURRENT_CAPACITY` must be set (1 for a single driver) or overlapping scheduled bookings are allowed. ASAP bookings are not counted.
- Order pricing does not include waiting, shopping time or unpaid return miles.
- No reschedule action for one-time bookings; customers cancel and rebook.
- Shopping where OTW buys the items (budget, substitutions, reimbursement) is not built. Current policy is prepaid pickup only.
- Hosted road routing needs `HERE_API_KEY`, `OTW_DISPATCH_BASE_LAT` and `OTW_DISPATCH_BASE_LNG`. Hosted card entry remains unverified.
- 19 moderate and 3 low dependency advisories remain, mostly build tools or indirect packages.

## Next
- PR 6 is live. The owner confirmed on 2026-12-31 that the partnership test reached the inbox, and reported `CRON_SECRET` added and the site redeployed. The first daily run is not yet observed.
- Audit rechecked on `main` 2026-12-31: 0 high, 0 critical.
- Awaiting owner approval: customer tariff, then a validated `OTW_PRICE_TABLE_JSON` setting following the `OTW_PROFIT_CONFIG_JSON` pattern so prices change without code edits.
- Then Resend domain setup for customer email.
