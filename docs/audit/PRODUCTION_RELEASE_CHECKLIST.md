# Production release checklist

[Release PR #2](https://github.com/Mayne0963/otw-chi/pull/2) records the previously authorized production release. Eleven migrations took the database to 52 applied, zero unresolved and no schema drift. Vercel application read access was verified and both live domains moved to the exact approved commit.

1. Pin the candidate tree and dependency graph. Review code, migrations and deployment assumptions.
2. Confirm the intended runtime binding and direct Neon branch without printing credentials. Verify the recovery window and record the pre-change timestamp.
3. Replay pending migrations on an isolated baseline and verify current workflows in staging. Obtain explicit production authorization.
4. Apply only authorized migrations. Verify migration status, schema parity and runtime role access before deploying the exact checked candidate.
5. Verify alias assignments and smoke-test public pricing, sign-in and catalogs. Watch runtime errors, payment failures and outbox backlog.
6. Roll back app traffic to a known compatible deployment if authorized. Retain additive migrations unless a separate database recovery is authorized.

Maintenance and reporting migrations exist on development. This checklist does not authorize applying them or activating services.
