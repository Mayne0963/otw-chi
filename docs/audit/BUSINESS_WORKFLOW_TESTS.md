# Business workflow tests

The fixed-price workflow has local evidence for invoice draft, versioned agreement, owner-bound acceptance, guarded invoice release and Stripe payment allocation. See the business-invoice reconciliation integration suite and [invoice operating notes](../business-invoice-drafts.md). Provider responses were simulated for these tests.

Industry-specific journeys through discovery, savings estimate, consultation, proposal, employees, booking, consolidated invoices, expense history and account management remain open. Recurring delivery and invoice tests support their specific steps only.

## Hosted automatic business proposal journey

Immutable Preview 89599fb at dpl_76kbBoNzb3m42zgaHYvMPNzzrisR reached READY and all four GitHub workflows passed. Chrome at 390 by 844 completed 18 checks through visible registration, weekly BUSINESS form submission, selected real address suggestions, automatic proposal preparation and redirect, business-specific proposal text, nonbinding terms, mobile width, retry, reload, signed-out redirect and a second account's empty proposal view. Both synthetic sessions ended with logout.

Read-only inspection in the isolated OTW database confirmed one lead with proposal version 1, weekly frequency, review required and 10821 monthly forecast cents matching the saved profit estimate. Operational orders and payments remained zero. The retry returned the original lead and proposal. Sanitized outcomes and the inspected mobile screenshot are under docs/audit/evidence/hosted-business-proposal-89599fb.*. This verifies automatic in-account preliminary proposal delivery for this scope. External email, agreement acceptance and test invoicing remain independent gates. No production changes or live commitments.

Proposal-to-membership review now has isolated PostgreSQL evidence for owner-bound source linking, concurrent repeat protection, changed-detail denial, server address validation and customer review-status retrieval. An explicit review fixture retained the source through existing agreement publication and acceptance. [Operating and migration procedure](../proposal-membership-handoff.md) distinguishes this from hosted administrator and provider invoice verification.
