# Integration status

Current isolated HERE postflight: the Preview server key and dispatch-base coordinates are empty; an existing local server credential returned HTTP 401 for a public-address geocode. Address suggestions alone do not prove server road routing. Hosted booking correctly fails closed before payment. A working authorized key and explicit synthetic base are required for the next road-priced journey. No credential was printed or copied into deployment settings. See [failed-run reconciliation](evidence/synthetic-booking-4adafce-reconciliation.json).

| Integration | Current evidence | Outstanding verification |
|---|---|---|
| GitHub | Remote main 040f588, development baseline c8ea6ce and review branch 352b7b6 recorded. Existing CI supplies build, audit and integration evidence. | Repeat on each scoped release. |
| Vercel | Live domain mapped to production dpl_5JZZhXPcC7f35MZ2ZJygXi8w8eac. Guest-route and maintenance Previews are separate. | Authenticate to the exact candidate with isolated provider settings. |
| Neon / Prisma | OTW production previously verified at 52 applied migrations. Disposable local replay of 54 migration files showed no schema drift. | Schema-only creation failed. A dedicated empty OTW staging database now resolves the database isolation dependency. |
| Neon Auth | Earlier synthetic staging sign-in, current production sign-in page renders. | Current hosted accounts, expiry and actual controlled recovery delivery. |
| Stripe | Signed local fixtures and prior limited hosted test billing. | Complete current sandbox payment, refund, provider statements and payout checks. |
| Resend | Local outbox with simulated responses. | Controlled inbox receipt and permissions. |
| HERE | Route and quote integration tests with controlled responses. | Current isolated provider call and failure handling. |
| Upstash and jobs | Repository and deployment configuration. | Verify isolation, failure recovery and alert delivery. |

## In-project staging isolation

The schema-only branch limitation has a verified alternative. The dedicated database otw_synthetic_staging on OTW's nonproduction vercel-dev branch began with zero user tables. All 55 migrations applied with no Prisma schema difference. Its dedicated runtime role has scoped public read/write privileges, no administrative membership, and no SELECT privilege on the inherited database's User table. The new database had zero User and ContactMessage rows before hosted tests.

Development Preview settings now point to that exact database. The build guard validates both hostname and database name. The existing isolated Auth provider is retained. These checks establish a synthetic database target. Current hosted sign-in and transactional journeys still require independent verification on the exact candidate.

Preview 0d733af verified the current isolated Auth provider through the app's normal registration, password and session routes. Read-only application-database evidence confirmed identity provisioning inside the OTW project. An inactive authenticated passenger request produced one preliminary lead and no order or payment. Hosted reset delivery and test checkout remain open.

## Current scoped business payment evidence

The isolated OTW database now has all 57 migrations. Preview 4f31787 collected the accepted 69900-cent business test invoice through the Stripe test API. Two original signed native events and four replays reconciled to one receipt; independent provider funding reads agreed. This does not verify hosted card entry, permanent callbacks, refunds or payouts. Development QA commit 883aeb2 passed all four GitHub workflows and reached READY Preview. See [collection evidence](evidence/hosted-invoice-collection-4f31787.json), [funding evidence](evidence/hosted-invoice-funding-4f31787.json) and [CI evidence](evidence/invoice-qa-ci-883aeb2.json). Production unchanged.

Vercel deployment metadata shows mixed Node versions: build config and middleware 24.x, normal application functions 22.x. Effective build/runtime consistency needs follow-up; no project configuration change was made.

## Verified middleware and current Auth postflight

The supported explicit Node middleware configuration resolved mixed runtime metadata: cc8dea3 reports nodejs22.x for all functions. All four workflows passed. The current checked-in browser harness and contained launcher each passed the same 27-check mobile journey. New synthetic identities were provisioned in OTW's dedicated application database with no services or financial effects. Their isolated Auth sessions were independently verified revoked after logout. Recovery delivery, elapsed expiry, additional roles, desktop coverage and permanent provider callbacks remain open.
