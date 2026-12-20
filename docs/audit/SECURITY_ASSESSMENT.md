# Security assessment

The committed dependency graph uses Node 22, pnpm 10.30.2 and a frozen lockfile. The 2026-12-20 audit of that exact graph reported 3 low and 17 moderate advisories in the full graph, and 3 low and 11 moderate in production. Both reports found zero high or critical advisories. The complete machine-readable reports are in the local evidence directory. See [dependency stabilization](../dependency-stabilization.md) for the earlier compatibility and ETARGET investigation. Current counts alone do not resolve each historical npm advisory.

Live guest checks confirmed denials for sampled dashboard and administrator routes. Isolated tests exercise signed-event validation, replay and selected role and resource checks. The production Vercel database binding was verified without publishing credentials. Independent review of each remaining advisory, secret rotation, tenant boundaries, rate limits, file accesses, CSRF and data handling continues. The production browser sweep did not run attacks or writes.

Contact replay protection was verified on isolated PostgreSQL. Concurrent repeats persist one message, lead and event, and a UUID cannot be reused with a different owner or payload. This is replay control. Contact rate limiting, content screening and distributed abuse controls remain unverified.
