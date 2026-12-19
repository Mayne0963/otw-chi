# Recurring service schedules

Customers can open Recurring service from Requests. Select a previously scheduled request with a saved road quote, choose the first local visit, enter its time zone, and set a daily, weekly or biweekly cadence and visit count. Each date is stored separately. Times remain fixed on the local calendar across daylight-saving changes. The scheduler rejects a nonexistent local time and uses the earlier instant when clocks repeat a time.

A saved series makes no payment, booking or dispatch commitment. When delivery operations are active, select Quote this visit and submit through the member booking form. The route and date come from the occurrence, and the normal routing, pricing, membership and payment rules apply. A confirmed occurrence links to the original booking. Cancel remaining visits prevents future confirmations. Manage confirmed bookings individually through Requests.

Apply migration 20261218000500_recurring_booking_series to the approved database. If rolling back, preserve series and occurrence links and reconcile any confirmed bookings through their existing records. Capacity reservations, automatic confirmation and recurring billing remain separate work.

## Scheduled booking capacity

Set `OTW_SCHEDULED_CONCURRENT_CAPACITY` to the number of scheduled deliveries the fleet can handle concurrently. An empty value leaves current booking behavior in effect. Set it to `0` to close new scheduled admissions, or use a positive integer to enable the shared limit. Apply migration 20261218000600_scheduled_booking_capacity and use the same value across booking runtimes before enabling it.

Admission counts overlapping scheduled requests from dispatch opening through the longer of the quoted duration or service window after the scheduled time. Adjacent intervals can share the same capacity. Unpaid requests hold their scheduled capacity while open. Cancellation or completion releases it. ASAP requests and unconfirmed series dates are excluded. The limit is a fleet planning control. Dispatch still checks actual driver capacity and service activation before assignment.

Review the delivery request index build and its lock time on a representative database before the approved production migration. For rollback remove the environment value before rolling back the application and preserve existing bookings.

For roster-based admission, apply migration 20261218000700_driver_availability, enter coverage in Drivers → Manage Availability and set `OTW_SCHEDULED_ROSTER_CAPACITY_REQUIRED=true` across booking runtimes. This can be enabled by itself or with a fixed fleet limit. A driver is counted once if their active windows cover the complete dispatch and service interval. Admission deducts one slot for each open booking that overlaps any part of the requested interval. This can reject a slot that a dispatcher could fit by assigning several staggered jobs to one driver. Dispatch still allocates individual drivers and checks live eligibility separately. Roster changes apply to new bookings. Review committed jobs when withdrawing coverage. Disable the flag to return to the fixed limit.
