# Business workflow tests

The fixed-price workflow has local evidence for invoice draft, versioned agreement, owner-bound acceptance, guarded invoice release and Stripe payment allocation. See the business-invoice reconciliation integration suite and [invoice operating notes](../business-invoice-drafts.md). Provider responses were simulated for these tests.

Industry-specific journeys through discovery, savings estimate, consultation, proposal, employees, booking, consolidated invoices, expense history and account management remain open. Recurring delivery and invoice tests support their specific steps only.

## Hosted automatic business proposal journey

Immutable Preview 89599fb at dpl_76kbBoNzb3m42zgaHYvMPNzzrisR reached READY and all four GitHub workflows passed. Chrome at 390 by 844 completed 18 checks through visible registration, weekly BUSINESS form submission, selected real address suggestions, automatic proposal preparation and redirect, business-specific proposal text, nonbinding terms, mobile width, retry, reload, signed-out redirect and a second account's empty proposal view. Both synthetic sessions ended with logout.

Read-only inspection in the isolated OTW database confirmed one lead with proposal version 1, weekly frequency, review required and 10821 monthly forecast cents matching the saved profit estimate. Operational orders and payments remained zero. The retry returned the original lead and proposal. Sanitized outcomes and the inspected mobile screenshot are under docs/audit/evidence/hosted-business-proposal-89599fb.*. This verifies automatic in-account preliminary proposal delivery for this scope. External email, agreement acceptance and test invoicing remain independent gates. No production changes or live commitments.

Proposal-to-membership review now has isolated PostgreSQL evidence for owner-bound source linking, concurrent repeat protection, changed-detail denial, server address validation and customer review-status retrieval. An explicit review fixture retained the source through existing agreement publication and acceptance. [Operating and migration procedure](../proposal-membership-handoff.md) distinguishes this from hosted administrator and provider invoice verification.

## Hosted proposal-to-membership review handoff

Immutable Preview 22be93d at dpl_6uh9aX4GjKw116ui7Ff4FwPoginZ reached READY and all four GitHub workflows passed. Mobile Chrome completed 26 checks through signup, recurring business request, automatic proposal, explicit Core plan selection, real form-field entry, review, submission and visible confirmation. The request carried its source proposal. Retry returned the same review ID, a changed plan returned 409, and the customer proposal page showed the pending review. Signed-out submission returned 401 and another account returned 404 without gaining access. The run ended with logout.

Read-only OTW synthetic database verification found exactly one linked PENDING request, matching owner, server qualification and a server-verified address timestamp. Invoice workflow and Stripe invoice references remained null. No agreements, payments, operational orders or memberships existed for the fixture. Evidence is docs/audit/evidence/hosted-proposal-review-22be93d.json with an inspected mobile layout screenshot. This verifies intake and review-status presentation, not a finalized invoice or agreement acceptance in hosted staging. Full hosted administrator review, agreement and provider invoice remain the next business gates. Production unchanged.
