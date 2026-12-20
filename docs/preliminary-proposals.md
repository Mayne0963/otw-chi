# Automatic preliminary business proposals

A recurring business service request with a server-calculated positive monthly forecast triggers preparation inside the lead-creation transaction. The version 1 snapshot contains the original amount, route request, requested frequency and start, creation time, quote-review requirement and nonbinding terms. Estimates are projected revenue, never a charge, signed agreement or collected funds. Existing road fallback retains its quote-review requirement.

Customers receive the proposal at /dashboard/proposals after submission and can return through their dashboard. Only the signed-in owning account can retrieve it. Delivery is an authenticated in-account view. It does not subscribe the customer to marketing or send external email. Admin copy drafts remain review aids and are no longer the only way these preliminary proposals are prepared and presented.

| Rule | Behavior |
|---|---|
| Trigger | Creation of a qualified recurring BUSINESS lead from authenticated booking intake |
| Conditions | Positive monthly forecast and supported recurrence; priced service planning available |
| Action | Save proposal with the lead and direct customer to account proposals |
| Timing | Atomic with successful request persistence |
| Duplicate prevention | Existing locked lead fingerprint and retry window; return saved snapshot |
| Failure handling | Preparation or persistence failure fails request creation; retry through normal form |
| Permissions | Same-account transactional in-app access; no email or marketing permission inferred |
| Audit | Lead ID, original preparedAt, version, saved assumptions and proposal text |
| Outcome | Customer reads preliminary proposal; no commercial acceptance or operational activation |

The latest 50 business requests are searched. Legacy records are not automatically backfilled because their provenance is unknown. New proposals require the server qualification column from migration 20261218001300_lead_qualification_source. No new migration accompanies proposal preparation. Personal, one-time and unpriced passenger or roadside requests receive no recurring proposal.

Local coverage is in tests/booking-road.integration.ts. Hosted verification must include the visible recurring BUSINESS form, automatic redirect, saved amount and owner isolation. Email delivery, provider retry recovery, proposal-to-agreement linking and complete contract/invoice execution remain separate gates.

Rollback may remove proposal navigation and presentation while retaining saved snapshots. Do not remove the server qualification checks when rolling back application behavior.
