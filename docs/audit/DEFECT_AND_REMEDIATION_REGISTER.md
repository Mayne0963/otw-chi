# Defect and remediation register

| ID | Observed issue | Correction and evidence | Release state |
|---|---|---|---|
| DEF-01 | FAQ and comparison redirect guests to sign-in. | PR #3 corrected the exact public-route guard. Current independent c2d0407 verification confirms comparison renders but FAQ is HTTP 404: a public guard alone does not provide page content. The earlier claim that both rendered does not establish current FAQ completion. | Guard change in development; FAQ content tracked separately below. |
| DEF-02 | Missing favicon, missing PWA precache assets and an absent driver manifest launch route. | Restored historical OTW assets, updated the launch route and advanced the cache version. Checked dimensions in the restored SVGs. | Development. Hosted install pending. |
| DEF-03 | Command omitted actual maintenance cost and mode-verified collections. | Added distinct receipts and completed maintenance totals with source-based reconciliation. | Development. Authenticated hosted verification pending. |
| DEF-04 | Historical receipts can lack verified test/live mode. | Segregated unclassified amounts. New provider receipts record mode. | Historical reconciliation pending. |
| DEF-05 | Schema-only branch creation failed in OTW. | Created an empty database on nonproduction vercel-dev, migrated it, verified a restricted runtime role and hosted contact behavior. | Database isolation resolved; remaining hosted journeys open. |
| DEF-06 | Guest probes to /business, /ride and an unknown path ended at sign-in. | Recorded browser responses. Confirm intended public routes before changing access rules. | Investigation pending. |
| DEF-07 | Nine visible anonymous booking controls lacked associated labels in the live mobile sample. | Added stable IDs and label associations. Isolated mobile Chromium found all eleven tested controls by label and reached them by Tab, with no unnamed visible controls. | Development; hosted verification pending. |
| DEF-08 | Contact invalid submissions had no visible feedback, storage failure interrupted the form, and confirmation read asynchronous search parameters synchronously. | Accessible field and form errors, retained values, pending state and awaited confirmation. Three isolated PostgreSQL tests and mobile browser checks passed. | Development; hosted verification pending. |
| DEF-09 | Middleware artifact used Node 24 while app and CI used Node 22. | Existing middleware config now explicitly selects nodejs. Immutable Preview c2d0407 reports nodejs22.x for every function including _middleware; four local middleware and eleven auth integrations passed. | Development; hosted auth journey pending. |
| DEF-10 | Public /faq has no page and responds HTTP 404. | Independent protected Preview read and stopped browser run confirmed the defect before signup. Added accessible content, native disclosures, footer navigation and sitemap entry. | Development; hosted page and keyboard verification pending. |

## Real sandbox follow-up

- Country mapping dropped current ISO country values from provider customer creation. Corrected using the existing country catalog. Six local regressions and real sandbox country US verification passed on 3e2367e.
- Administrator invoice summary claimed delivery had not started after a recorded release. List and detail now display historical release without claiming payment. Eight hosted postflight checks passed on 31b9940.
- Accepted agreement text had low light-theme contrast. Corrected theme colors measured 5.47 light and 12.34 dark in hosted rendering. Customer links during access holds are now withheld with an unavailable message; this conditional view has three local rendering regressions.

These corrections do not establish complete enterprise readiness. API-driven sandbox invoice collection now has native-event and independent funding evidence. Hosted card entry, permanent callbacks and the remaining requirement matrix remain open.
