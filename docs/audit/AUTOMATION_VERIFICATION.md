# Automation verification

Booking acknowledgments have a persisted outbox, atomic enqueue, stable replay key, worker delivery, bounded retries and administrator visibility. [Operating notes](../booking-acknowledgements.md) and EXECUTION.md record the simulated delivery and recovery results.

Current hosted delivery and measurable outcomes require verification for consultation scheduling, preliminary proposals, abandoned booking recovery, referral campaigns, feedback, renewal and reengagement. For each workflow record trigger, eligibility, timing, permission, idempotency, failure, retry, escalation, audit, and outcome. The public sweep sent no marketing communication.

Automatic preliminary proposal preparation and authenticated in-account delivery are now implemented. Isolated PostgreSQL verifies one snapshot per deduplicated request, owner isolation and no external effects. [Trigger and operating rules](../preliminary-proposals.md) define timing, permissions and failures. Hosted browser delivery and provider email remain unverified.

Hosted 89599fb now verifies automatic in-account preliminary proposal delivery, duplicate replay, reload persistence and account isolation. All 18 browser checks and all four CI workflows passed. [Outcomes](evidence/hosted-business-proposal-89599fb.json) support this delivery channel only. External email and proposal-to-agreement-to-invoice completion remain open.
