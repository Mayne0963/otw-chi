# OTW V4: record, settings and rollback

Status: built and tested. Not released. Nothing here turns on a payment, a subscription or a purchase.

## What exists

| Area | Where |
| --- | --- |
| Versioned settings (prices, extras, costs, plans, routes, limits, availability) | `lib/otw-config.ts`, table `OtwConfigVersion` |
| Customer price and stacking rules | `lib/service-quote.ts` |
| Cost, profit floor, business route check | `lib/service-economics.ts` |
| Mayne Miles credit ledger | `lib/mayne-credits.ts` |
| Confirmed quotes, customer approval, actual trip results | `lib/service-quotes.ts`, `/quote/[token]` |
| OTW Extend (purchase advance, pay at delivery) | `lib/otw-extend.ts` |
| Service preferences | `lib/customer-preferences.ts`, `/preferences` |
| Representative checks | `lib/driver-compliance.ts`, `/admin/drivers/[id]/compliance` |
| Admin | `/admin/otw/quotes`, `/admin/otw/control`, `/admin/otw/extend` |
| Public estimate | `POST /api/otw/estimate/quote` |

Every page, email, checkout and estimate reads prices from `getOtwConfig`. It uses the newest saved version, or the built-in version 0 when none is saved or the table is missing. Quotes keep the version and cost rates they were made with.

## Rules

- Money is whole cents. Trip miles are rounded to the nearest 0.1 and run from pickup to dropoff through every stop.
- One urgency level per request. A holiday replaces after-hours. Fragile includes special handling. Dedicated hours replace shopping, waiting, stop and return charges, and never cost less than the normal trip.
- Hours and holidays use Fort Wayne time.
- Floor: `(direct cost + fixed card fee) / (1 - card rate - margin)`. Credit counts as the cash OTW kept for it, with no second card fee. Goodwill credit is left out of the floor because it is a marketing cost.
- A price below the floor needs a written reason. A price above the customer's estimate needs a note, and the customer sees the difference before approving.
- One Mayne Mile is $3.00 of service. Each payment creates a purchased part that never expires and a promotional part dated 90 days out. Oldest payment first; within a payment, the promotional part first. Returned credit goes back to the same place, with at least 30 days left.
- New subscriptions carry `creditModel` in Stripe metadata. Subscriptions without it keep their old mileage terms and balances.
- One Business Mayne Mile is one included route mile. It is separate from personal credit.
- Extend: one open advance per member, company-wide limit, exact payment before handover, and a different person counts the cash.

## Settings in Vercel

| Variable | Default | Effect when `true` |
| --- | --- | --- |
| `OTW_MEMBERSHIP_SALES_ACTIVE` | off | Allows membership checkout. Also needs the next one. |
| `OTW_MAYNE_CREDITS_ACTIVE` | off | Lets customers use credit on a quote |
| `OTW_CREDIT_EXPIRATION_ACTIVE` | off | Sends notices, then ends promotional credit. Purchased credit is never affected. |
| `OTW_EXTEND_ACTIVE` | off | Allows purchase advances |

`OTW_PRICE_TABLE_JSON` and `OTW_PROFIT_CONFIG_JSON` are no longer read.

The cost figures in this repository are samples because it is public. Enter the real ones on `/admin/otw/control` under "Costs and margin".

## Release order

1. Back up the database, then apply `20270102000100_otw_v4`. It only adds tables and five enum values.
2. Merge. Before step 1 the site still works with built-in prices, but quotes, balances, preferences and saved settings are unavailable.
3. Enter the real costs on `/admin/otw/control`.

## Rollback

1. Redeploy the previous version. It ignores the new tables, so this is safe alone.
2. To undo one price change, save the earlier numbers as a new version. Versions are never edited.
3. Only if the tables must go: export them, then run `rollback.sql` from the migration folder. That deletes quotes and credit history.

## Not built

- The customer screen for requesting an Extend purchase. The rules, admin steps and tests exist; the feature is off.
- Automatic credit removal when Stripe refunds a membership. An administrator enters the invoice on the control page.
- Automatic business invoices for routes, and automatic dispatch from an accepted quote.
- Preferred scheduling, representative requests and concierge coordination are handled by people.
