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
- Tariff in `lib/pricing.ts` is below the planning cost model (`lib/otw-profit-engine.ts` defaults) at every distance checked. Needs verified owner costs and a pricing decision. The FOOD minimum is $6.49 while `/pricing` advertises from $9.99.
- `OTW_SCHEDULED_CONCURRENT_CAPACITY` must be set (1 for a single driver) or overlapping scheduled bookings are allowed. ASAP bookings are not counted.
- Order pricing does not include waiting, shopping time or unpaid return miles.
- No reschedule action for one-time bookings; customers cancel and rebook.
- Shopping where OTW buys the items (budget, substitutions, reimbursement) is not built. Current policy is prepaid pickup only.
- Hosted road routing needs `HERE_API_KEY`, `OTW_DISPATCH_BASE_LAT` and `OTW_DISPATCH_BASE_LNG`. Hosted card entry remains unverified.
- 19 moderate and 3 low dependency advisories remain, mostly build tools or indirect packages.

## Next
- PR 6 went live 2026-12-31. One production partnership test was accepted, reference 94a81038-2848-4476-bfae-7a3d01b27158. Owner inbox receipt still to be confirmed.
- `CRON_SECRET` was missing in Vercel on 2026-12-31. Daily retries do not run until it is added and the site is redeployed.
- Then: owner costs for a pricing decision, and Resend domain setup for customer email.
