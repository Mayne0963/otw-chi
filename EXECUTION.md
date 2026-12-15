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
