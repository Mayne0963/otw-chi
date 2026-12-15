# Execution ledger
## 2026-12-15 · M1 open
Attached isolated branch checkout at 2bbab95, 34 ahead of origin/main. Original main has unpublished work and staged marketing pages. Leave untouched. Codex Goal active. GitHub push runs 49456367967 (repository audit) and 49456367873 (profit checks) succeeded. Audit uses placeholder DB and skips migrations. Earlier commits added intake, sales stages and communication drafts. No delivery proof inferred.

Node 22.14, frozen pnpm install ignoring scripts, explicit Prisma generate with disposable URL. 39 files / 136 tests passed. Lint 0 errors, 55 warnings. PostgreSQL 14.17 private Unix socket fresh deploy succeeded but Prisma diff found missing webhook processedAt/error, receipt audit many-to-many table and two employee timestamp default mismatches. Acceptance for repair is fresh replay, repeat deploy and empty schema diff without changing historical SQL or dropping defaults.

Priority findings
1. Payment integrity. Stripe webhook inserts event before processing and returns 200 on unique conflict. Exercise failed handler retry and concurrent replay before trusting settlement. Check all three booking paths and both checkout paths for consistent activation, authorization and idempotency.
2. Dependency risk. pnpm audit --prod reports 10 critical, 120 high, 133 moderate, 21 low counts including transitive paths. Triage reachable versions and retest updates. No inference of exploitation.
3. Deployment. Next App Router (87 tracked route.ts and 87 page.tsx), Prisma/Postgres, Neon Auth, Stripe, HERE, email and Vercel. Build invokes migration script, preview skips migrations. vercel.json schedules weekly driver tiers only. Verify other workers and provider configuration. CI build lacks explicit isolated DB and sets empty CI flag.
4. Pricing. HERE requests three legs concurrently including base return. Planning multiplier fallback and fixed time assumptions need review against charged prices. Distinguish opportunities from signed or paid work.
5. Continue manual role and privacy walkthroughs, deployment inspection, browser and accessibility checks, provider isolation and load/cost measures. No staging or production claims.

### Schema repair
Added 20261215000100_align_webhook_and_receipt_schema and modeled both existing updatedAt defaults. Upgraded the baseline DB and independently replayed all 40 migrations into otw_replay. Second deploy found no pending migrations. Both Prisma diffs empty. Regenerated client, typecheck passed, 136/136 tests passed again. Added PostgreSQL 16 replay to branch audit. Production build started with SKIP_MIGRATIONS=true. No provider credentials supplied.
Before authorized promotion compare target schema and migration history to baseline, verify backup restore and stop on preexisting divergent columns or relations. Rehearse pnpm exec prisma migrate deploy on disposable staging then check pnpm exec prisma migrate status and pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code. For app rollback retain additive columns and table, redeploy previous compatible artifact. Investigate partial DDL before any repair. Never reset shared data.

### Admin status and build acceptance
First build compiled then failed at page collection without Neon Auth URL. Test with explicit nonfunctional CI fixtures, strict validation and migrations disabled. Admin migrate POST lists schema metadata after session check alone. Require 401 anonymous, 403 unmapped and all non-admin roles, no schema reads on denial, existing admin result and generic 500 without provider details.

GitHub 550d9c4 audit 49663532406 and profit 49663532650 passed. Production compilation with strict CI and nonfunctional build fixtures passed, including repeat after route fix. No live integration verification. Corrected misleading migration button and empty-table success display after build began. Final UI typecheck and scoped ESLint passed. Full Vitest 143/143 in 40 files including seven diagnostic authorization cases. CI now runs strict fixture build on development pushes. Check final remote jobs on resume.

Next M1 actions: triage critical audit paths (better-auth, next, proxy-addr, cross-spawn, maplibre-gl), verify identity linking policy in lib/auth/roles.ts, test webhook failure/retry and inspect estimate inputs versus settlement. Review staging configuration and performance, accessibility and mobile flows. Investigate caught missing checkout.sessions mock during stripe-webhook-fix test. No production changes. Disposable local cluster stopped after validation.

### M1 identity binding
Inspection found account reassignment by email in getCurrentUser, dashboard sync and checkout. Acceptance: use the authenticated subject for existing accounts, never transfer native or privileged records by email, allow only verified customer partner placeholders to be claimed atomically, provision first-time users as customers with a profile, reject ambiguous matches and fail closed on races. Both membership checkout entries must apply the same rule before customer or checkout creation. Test conflict and success paths in isolation.

664cf63 passed GitHub CI 49664010974, audit 49664011255 and profit 49664011113. Consolidated account resolution. Local PostgreSQL 14.17, Prisma adapter-pg 7.4.1, simulated provider session and Stripe client. pnpm exec vitest run --config vitest.integration.config.ts passed 8 cases including five concurrent provisions and competing partner claims. pnpm test passed 143/143, typecheck and changed-file ESLint passed. CI runs integration suite against migrated PostgreSQL 16. Local tests use dedicated /tmp/otw-v2-db socket, port 55482, otw_ci. Provider login and production data remain unverified. Conflicting native accounts require identity recovery instead of automatic reassignment.

### M1 checkout integrity acceptance
Three consumer pages display identical prices but checkout tried request priceId first and could overwrite subscription plan before payment. Require one matching consumer plan for all supplied identifiers, exact active monthly USD fixed price, no Stripe writes on mismatch, and no entitlement change before webhook. Preserve five published prices and perks. Test both checkout paths and disabled state.

d5a1ed5 passed GitHub CI 49664561095, audit 49664561939, profit 49664561010. Checkout now uses one catalog for three pages and both checkout entries. Redirect origin uses NEXT_PUBLIC_APP_URL, which must match the deployment. Existing consumer rates and perks preserved. Local PostgreSQL cases 21/21 with simulated Stripe, unit 143/143, scoped ESLint, typecheck and strict isolated production build passed. Real sandbox Stripe price mappings, concurrent purchase idempotency and webhook recovery remain unverified.

### Dependency remediation acceptance
Trace direct Next and MapLibre, transitive cross-spawn under Prisma tooling, proxy-addr through unused neon-js, better-auth via Neon Auth. Remove unused packages only after reference review. Require frozen install, comparable production audit, lint, tests, typecheck and production build. Verify real login separately before release.
