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
| OTW Extend (purchase advance, pay at delivery) | `lib/otw-extend.ts`, `/extend` (hidden while off) |
| Refund and dispute reconciliation for credit | `lib/membership-refunds.ts`, `settleReversal` in `lib/mayne-credits.ts` |
| Business routes, visits and sandbox invoices | `lib/route-billing.ts`, `/admin/otw/routes` |
| Owner-only decisions | `lib/owner.ts` |
| Service area | `lib/service-area.ts` |
| Service preferences | `lib/customer-preferences.ts`, `/preferences` |
| Representative checks | `lib/driver-compliance.ts`, `/admin/drivers/[id]/compliance` |
| Admin | `/admin/otw/quotes`, `/admin/otw/control`, `/admin/otw/extend` |
| Public estimate | `POST /api/otw/estimate/quote` |

Every page, email, checkout and estimate reads prices from `getOtwConfig`. It uses the newest saved version, or the built-in version 0 when none is saved or the table is missing. Quotes keep the version and cost rates they were made with.

## Rules

- Money is whole cents. Trip miles are rounded to the nearest 0.1 and run from pickup to dropoff through every stop.
- One urgency level per request. A holiday replaces after-hours. Fragile includes special handling. Dedicated hours replace shopping, waiting, stop and return charges, and never cost less than the normal trip.
- Hours and holidays use Fort Wayne time.
- Floor: the lowest price that gives both the minimum margin and the minimum dollars left, after card fees. The target uses a higher margin, and Rescue has its own. Credit counts as the cash OTW kept for it, with no second card fee. Goodwill credit is left out of the floor because it is a marketing cost.
- A binding quote needs total driving: to the pickup, the trip, and back. It is filled in when a road route was found, or typed by a person. Saved costs are also required.
- A price below the floor needs the owner and a written reason. A price above the customer's estimate needs a note, and the customer sees the difference before approving.
- One Mayne Mile is $3.00 of service. Each payment creates a purchased part that never expires and a promotional part dated 90 days out. Oldest payment first; within a payment, the promotional part first. Returned credit goes back to the same place, with at least 30 days left.
- New subscriptions carry `creditModel` in Stripe metadata. Subscriptions without it keep their old mileage terms and balances.
- One Business Mayne Mile is one included route mile. It is separate from personal credit.
- Routes: a visit runs from first stop to last, and its time includes driving between stops, loading and waiting. Miles are pooled by month. The price is the same in four- and five-week months. Extra work is billed only when it happened and the customer approved it. A route whose worst month misses the floor can be started only by the owner.
- Refunds and disputes: current totals are read from Stripe, so repeated, late or reordered events end at the same result. Unspent credit is removed in proportion. Credit already spent is listed for the owner and never charged.
- Extend: OTW BLACK only, 90 paid membership days, 10 prepaid completed services, $100 a member and $250 in total by default. One open advance per member, exact payment before handover, and a different person counts the cash.

## Settings in Vercel

| Variable | Default | Effect when `true` |
| --- | --- | --- |
| `OTW_MEMBERSHIP_SALES_ACTIVE` | off | Allows membership checkout. Also needs the next one. |
| `OTW_MAYNE_CREDITS_ACTIVE` | off | Lets customers use credit on a quote |
| `OTW_CREDIT_EXPIRATION_ACTIVE` | off | Sends notices, then ends promotional credit. Purchased credit is never affected. |
| `OTW_EXTEND_ACTIVE` | off | Allows purchase advances. Also needs the next one and an owner list. |
| `OTW_EXTEND_CLEARED` | off | Records that operations, insurance and legal are cleared |

| Variable | Default | Use |
| --- | --- | --- |
| `OTW_OWNER_EMAILS` | empty | Sign-in emails that may change prices, approve below-floor quotes, and control Extend. Empty means nobody can. |
| `OTW_ROUTE_INVOICING` | empty | `sandbox` with a Stripe test key prepares practice invoices. There is no live mode. |

The build stops if these switches contradict each other. A preview that holds a live Stripe key still opens, but every Stripe request from it is refused.

Stripe must send these events before credit sales begin: `invoice.paid`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`.

`OTW_PRICE_TABLE_JSON` and `OTW_PROFIT_CONFIG_JSON` are no longer read.

The cost figures in this repository are samples because it is public. Enter the real ones on `/admin/otw/control` under "Costs and margin".

## Release order

1. Run `scripts/rehearse-migration.sh` on a local PostgreSQL. It checks migration, rollback and backup restore with synthetic customers.
2. Back up the production database (a Neon branch is enough), then apply `20270102000100_otw_v4`. It only adds tables, one constraint set and five enum values. The current site ignores them.
3. Set `OTW_OWNER_EMAILS` in Vercel for Production.
4. Merge, and check home, pricing, the request form and one contact email.
5. Sign in as the owner and save the real costs on `/admin/otw/control`.

Leave every money switch off. The site then only takes estimates, requests, waitlist sign-ups and business quote requests, and says that service is not open yet.

## Rollback

1. Redeploy the previous version. It ignores the new tables, so this is safe alone.
2. To undo one price change, save the earlier numbers as a new version. Versions are never edited.
3. Only if the tables must go: export them, then run `rollback.sql` from the migration folder. That deletes quotes and credit history.

## Not built

- Live route billing, and automatic dispatch from an accepted quote.
- Preferred scheduling, representative requests and concierge coordination are handled by people.
