# Lead qualification provenance

Public lead metadata is user input. It is saved under metadata.clientMetadata and never authorizes sales workflow, ownership, financial classification or qualification. The payload schema rejects top-level qualificationSource. sourcePage remains an attribution hint supplied by the caller.

Only server-generated authenticated booking intake sets OtwLead.qualificationSource to AUTHENTICATED_BOOKING_V1. Command forecasts query this database column in addition to /order attribution and server calculation metadata. Public clients cannot set this column. These forecasts remain estimates and do not represent contracted or collected revenue.

Migration 20261218001300_lead_qualification_source adds a nullable TEXT column without updating or deleting records. Apply it before deploying the candidate. Regenerate Prisma clients from the checked-in schema. Normal deployment uses prisma migrate deploy with an explicitly verified authorized target and migration credentials.

The isolated OTW staging database received the exact migration SQL through Neon, then Prisma migrate resolve --applied recorded that manually applied migration using its verified Preview connection. This is only evidence for that synthetic database. Production application requires separate explicit authorization and target verification.

Historical leads have unknown provenance, including legitimate previous bookings. They remain stored and are counted as unverified booking-source leads, excluded from forecasts. Do not backfill qualificationSource merely because their metadata resembles a server estimate. A server requalification workflow with validated owner and route inputs remains a separate requirement.

For application rollback, retain the provenance filter or disable pipeline reporting. Rolling back to a build that trusts arbitrary root metadata reintroduces the defect. Leave the additive column in place and preserve leads. No destructive down migration is required.

Local tests verify new public forged fields, legacy root forgery, top-level source rejection, legitimate qualification and administrator denial. Recorded Stripe financial totals are independent of this forecast path.
