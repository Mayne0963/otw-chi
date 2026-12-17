# Recover live pricing and verify the database target

Vercel logged Prisma P2021 on the live pricing route at deployment 72f3ab5 and on rollback candidate 6f3ced70. The configured database could not resolve public.MembershipPlan. The designated Neon production database does have that table. A 200 response alone is insufficient because Next.js can stream an error into an otherwise successful response.

The pricing fallback was verified on Preview at 6ed299a. It renders the public catalog during a failed database read and disables consumer checkout and business invoice requests until the catalog is available. Resolving the runtime connection is necessary to restore the affected database-backed features.

## Verify before any production change

1. Identify the current deployment for both live domains in Vercel. Use its immutable deployment record and runtime error logs. Project settings can change after an artifact is built.
2. Identify the credential used by the deployment's application runtime. See `lib/dbUrl.ts` for precedence. The runtime reads `DATABASE_URL`, `NEON_DATABASE_URL`, `POSTGRES_PRISMA_URL`, then `POSTGRES_URL` before using a direct connection fallback. Compare the endpoint, database name and role in the deployment's effective configuration. Independently confirm the intended endpoint and database name in Neon.
3. In an authorized terminal, inject the selected connection through a secret store as `OTW_VERIFY_DATABASE_URL`. Set `OTW_EXPECTED_DATABASE_HOST` and `OTW_EXPECTED_DATABASE_NAME` from the independently verified Neon target. Run:

   ```sh
   node scripts/verify-database-target.mjs
   ```

   The verifier uses the existing Neon client, accepts equivalent pooled and direct endpoint names, and declines unexpected targets before making a request. It returns only a status and names of missing or unreadable tables. It runs one catalog SELECT and checks table-level read privileges using the application's role. It does not read customer rows, run migrations, or establish write access, schema parity or complete application health.
4. If the runtime target differs, prepare a candidate with the corrected binding and keep migrations disabled during the build. Obtain explicit owner authorization before any production environment edit, deploy or traffic change. Do not run migrations against an unidentified database. If the verified database has schema differences, inspect migration history and test changes on an isolated copy before seeking separate approval.

## Verify recovery and rollback

Confirm that the protected candidate renders `/pricing` with the published plan content and no streamed error. Verify authenticated flows, server-side activation controls and database connectivity using the authorized environment and fixtures. Keep live payments and commercial activation off the recovery checklist unless separately authorized.

After an authorized release, repeat the public HTML check and watch production logs for pricing and database errors. Confirm the live domain mappings and record the deployment and Git SHA. Use a prior deployment as a rollback target only after proving its pricing page renders and its database and authentication bindings are compatible. The previous candidate inspected during this incident produced the same missing-table error.
