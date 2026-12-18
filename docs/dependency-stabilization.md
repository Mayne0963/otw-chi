# Priority Zero dependency stabilization

## Reproduced evidence

Compared the iMac main checkout and the attached development branch at 6f3ced7. Main had three staged marketing files and an unpublished commit. The development checkout had an untracked npm v3 lock with Prisma 7.10.1, Better Auth 1.7.6 and Zod 4.1.13 at the root. The committed pnpm graph had Prisma 7.4.1 and Better Auth 1.7.30 through overrides. No tracked dependency edits were present before this change.

| Audit graph | Critical | High | Moderate | Low |
| --- | ---: | ---: | ---: | ---: |
| Copied npm lock | 1 | 6 | 3 | 1 |
| pnpm baseline, full | 0 | 72 | 102 | 10 |
| pnpm baseline, production | 0 | 57 | 94 | 10 |
| Remediated pnpm, full | 0 | 0 | 18 | 3 |
| Remediated pnpm, production | 0 | 0 | 12 | 3 |

The tools count differently. npm groups affected packages including meta-vulnerabilities. pnpm reports advisories and their dependency paths. Production graph membership does not establish application reachability. See the dependency-security workflow artifacts for complete JSON paths, including low and moderate findings.

The npm copy reproduced the reported severity counts. Better Auth 1.7.6 introduced the critical entry for an OAuth-state authentication bypass reported in [GHSA-965c-763c-88jm](https://github.com/advisories/GHSA-965c-763c-88jm). This is separate from the Drizzle rate-limiting advisory [GHSA-44jh-23m7-hpcf](https://github.com/advisories/GHSA-44jh-23m7-hpcf). The local Neon client packages and Neon's hosted Auth service are separate deployment surfaces. The local audit does not establish the hosted service's version or configuration.

The copied npm lock and manifest reproduced the proposed `undefined@undefined` fix without force. npm represents the fix as `{"isSemVerMajor":true}` without a name or version for Zod and Neon Auth. Direct and nested Zod are affected. The nested Auth and Auth UI pins create a circular meta-vulnerability in the npm audit. The unsafe recommendation is removed from the supported installation path by enforcing pnpm and updating the actual resolutions. The npm force command was never executed, so its original terminal exit was not independently reproduced.

## Changes and compatibility

- Kept Neon Auth 0.7.0-beta, the managed account store and OTW's existing auth APIs. Kept the Better Auth 1.7.30 family and updated Zod 4.1.13 and Neon-pinned 4.5.4 to 4.6.6 for [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
- Upgraded the Prisma CLI, client, and Neon and PostgreSQL adapters together to 7.10.1. Registry metadata lists support for Node 22.12 and later in the 22 series. Prisma Config 7.10.1 pins Effect 3.20.0. The scoped override to Effect 3.22.1 fixes [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw). A 41-migration clean replay, repeat deploy and empty schema diff verified the combination on isolated PostgreSQL 14.17.
- Removed unused Resend SDK, Veryfi SDK and React Router DOM declarations after source reference checks. The current Resend transport uses the REST API directly. The npm Resend to Svix to uuid path is absent from pnpm. [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) remains moderate under Daveyplate UI to InstantDB. Verify reachability before changing that upstream subtree.
- Applied narrowly versioned overrides for vulnerable XML, glob, YAML and other transitive tooling. Kept the ESLint major and rules. The registry still labels React Email Components 1.0.12 and lodash 4.18.0 deprecated. React Email is upstream of the auth UI. Lodash 4.18.0 resolves the high advisory. Review supported vendor replacements separately.
- One upstream peer remains. Neon Auth 0.7.0-beta declares Auth UI 0.4.0-beta as a dependency, while that UI declares Auth 0.6.0-beta as its peer. Kept the current managed SDK. Scoped Daveyplate UI 3.4.0 to Better Call 1.4.6, which matches its nested API Key peer. The Next build and SDK integration suite passed with that change. Confirm hosted registration, login, logout, recovery and expiration with an isolated tenant before closing Priority Zero.

## Installation and rollout

Use Node 22 and Corepack pnpm 10.30.2. The pnpm lock is the sole committed lock. Frozen installation and Prisma generation are repeatable from an empty directory without database credentials. Vercel commands explicitly use Corepack. Confirm actual Vercel project overrides and build logs during staging. See [Vercel package managers](https://vercel.com/docs/package-managers).

The build no longer runs database migrations. Apply the release's migrations explicitly against an authorized database with `pnpm prisma:deploy` before deployment. Review pending changes on an isolated database first. Dependent milestones remain on hold while Priority Zero verification is open.

## Preview binding verification

Vercel built development revision 8041b32 to READY and logged Node 22 and pnpm 10.30.2. The development branch has no branch-specific Auth or database assignment. Its fallback Auth, database, Stripe and Resend variables are also assigned to Production. The visible Neon branches are initialized with parent data. Treat the preview as build evidence only. Before running hosted test journeys, bind a synthetic-only Neon database and Auth tenant, Stripe test keys and restricted communication sinks to the development branch. Confirm explicit separation using environment metadata and test-provider identity without printing connection values.

## Synthetic hosted staging

A separate Neon project named OTW Priority Zero Staging hosts the empty `otw_staging` database and managed Auth. It uses a 0.25 CU compute, a five-minute suspend timeout and development quotas. No production data was copied. All 41 migrations applied, the next deployment found none pending and Prisma reported no schema difference.

The development branch has dedicated Preview variables for the database, Auth, and session signing. The application origin is the Vercel branch alias and the Auth tenant trusts that origin. Stripe uses nonfunctional test-prefixed placeholders until sandbox credentials are available. Commercial delivery and membership sales are disabled. Transactional mail, webhooks, partner intake, shared rate-limit credentials and HERE secrets are cleared for this preview. The Vercel build validates the designated hosts and these safe defaults without printing secret values. Production and unrelated preview settings were untouched.

Use synthetic identities and the protected branch alias for hosted Auth tests. Password recovery delivery requires a controlled mailbox or capture transport. Set up actual test-mode Stripe, routing and communication sinks before claiming full end-to-end verification. Keep connector tests on the isolated data path and record their evidence in EXECUTION.md.

The protected preview for revision aab3cff passed hosted signup, login, session restoration, logout, expiry and unauthorized access checks. A synthetic inactive booking created a preliminary lead and reused its ID on retry. The isolated database confirmed zero order and payment rows after the journey. Expiry was induced for a single synthetic user and verified with an upstream check. Hosted password reset delivery and Stripe test settlement still require dedicated test integrations. See [Vercel build evidence](https://vercel.com/amaris-projects-711b2577/otw-chi/2beZELJJKYLnpLyz9VjfAC6n5z85).

A separate temporary Stripe sandbox is available for the protected preview. Its five monthly test prices mirror the existing membership catalog. Only synthetic QA accounts may start membership checkout. Browser checkout returned a valid test session but omitted the card form on the unclaimed sandbox. The test session was expired, then a Stripe API test payment produced a $99 test invoice. The isolated preview processed the real signed Stripe CLI events and stored one payment, one grant of 60 miles and the later subscription cancellation. Use the sandbox and an authenticated test webhook relay for repeat checks. Preview checkout fails closed at 00:00 UTC on December 23, 2026 unless a replacement sandbox is configured and verified. The relay was stopped after testing. Hosted password recovery and card entry remain separate verification items.

Revision a613886 passed a hosted three-way retry test against the Stripe sandbox. Each request returned the same test session. Stripe reported one unpaid session, which was expired after the check. The current temporary sandbox does not have card charges enabled and the workspace's shared test account has two enabled webhook destinations. Keep hosted card entry testing on a dedicated charge-capable sandbox.

Hosted recovery accepted a request for a disposable staging account, but the inbox test did not verify a usable reset link before cleanup. Mail.tm supplied the disposable inbox and it was deleted. Automatic approval review rejected public tunneling of signed password-recovery events through Cloudflare because their payload can contain a reset credential. The Neon webhook was left unchanged. Complete recovery through an approved staging SMTP or delivery capture channel.

## Follow-up npm output and PostCSS patch
Audited a disposable copy of the npm-generated lockfile in the development checkout. npm reproduced nine findings, including the critical Better Auth GHSA-965c-763c-88jm in 1.7.6. npm audit fix --force tried an undefined package and version while remediating a transitive chain. The npm resolution also selected incompatible Better Auth and Better Call peers because it does not apply the pnpm override configuration. Keep the committed pnpm lock authoritative.

Fresh audits of the committed pnpm lock returned zero high and critical findings before and after the PostCSS update. PostCSS 8.5.18 was affected by GHSA-fxqj-rqcc-2cmp. The verified 8.5.35 update removed it. Full pnpm totals moved from 3 low and 18 moderate to 3 low and 17 moderate. Production moved from 3 low and 12 moderate to 3 low and 11 moderate. The remaining Neon Auth UI prerelease peer warning is documented above. A frozen pnpm install, Prisma 7.10.1 generation, 186 units and an isolated production build passed. The application used Prisma 7.10.1 for that validation.

## Prisma manifest and lockfile synchronization

Revision 93f9925 changed the client declaration from an exact version to ^7.10.1 without refreshing the lockfile importer. The four GitHub workflows and the Vercel Preview failed. A clean snapshot reproduced ERR_PNPM_OUTDATED_LOCKFILE with Corepack pnpm 10.30.2. Aligning the importer specifier restored the frozen install while retaining the resolved Prisma CLI, client and adapters at 7.10.1. Changes to dependency ranges require committed lockfile updates even when the resolved package stays at the same version.

Full and production JSON scans both reported zero high and critical findings. The full scan found 17 moderate and 3 low findings. The production scan found 11 moderate and 3 low findings. The security workflow uploads the complete audit reports. The recorded local package-manager change was excluded from this repair.
