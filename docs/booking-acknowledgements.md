# Booking acknowledgment delivery

An operational booking made through the public order API, member quote submission or dashboard form saves one customer acknowledgment in the same database transaction as the booking. Eligible bookings use the authenticated account's email and the existing transactional Resend configuration. This message confirms receipt only. Inactive-service inquiries, partner orders and legacy drafts do not enter this queue. Synthetic Preview and environments without Resend credentials skip email creation and sending.

## Delivery and recovery

The booking path attempts delivery after commit. Failure to send leaves the booking intact. The authenticated cron endpoint scans up to 20 due jobs in batches of five. A database lease protects concurrent workers. The saved recipient, sender and content are reused with the same Resend idempotency key. Transport errors, rate limits and provider server errors retry with backoff. Permanent failures go to review.

The job uses a 23-hour window from its first attempt and at most five attempts to stay within Resend's 24-hour idempotency retention. The daily Vercel schedule is compatible with daily-only scheduling and may miss that window after a failed immediate attempt. Inspect review records rather than resending them. Before any manual follow-up, check the provider activity for the request and confirm that no acknowledgment was accepted. A SENT state records API acceptance. Inbox delivery requires separate provider evidence. Saved content and recipient are cleared after acceptance or terminal review. The request ID, status, attempt count, provider ID and error category remain for audit.

In OTW-OS, open Booking acknowledgments to see how many jobs need review or are due for an attempt. The dashboard links to up to eight requests and shows review jobs first. The request detail shows the attempt count, provider acceptance time and reference when available, and the most recent error category. An unavailable status indicates the queue could not be read.

## Release and rollback

1. Rehearse the additive migration on disposable PostgreSQL. Confirm no schema differences and run the booking, duplicate and provider failure tests.
2. Before an authorized production release, verify the effective database target and apply migration 20261217000100_booking_acknowledgements against that reviewed target. Confirm the readiness verifier can read the new table. Keep production data and credentials out of tests.
3. Verify provider configuration and the cron credential through the authorized environment. Use a controlled nonproduction mailbox to verify delivery before relying on inbox receipts.
4. On rollback, keep the additive table and any queued records. Stop the schedule or revoke the worker's access before switching to a release that cannot drain the queue. Preserve accepted receipts and review records until reconciliation is complete.
