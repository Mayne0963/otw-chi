# Recurring service schedules

Customers can open Recurring service from Requests. Select a previously scheduled request with a saved road quote, choose the first local visit, enter its time zone, and set a daily, weekly or biweekly cadence and visit count. Each date is stored separately. Times remain fixed on the local calendar across daylight-saving changes. The scheduler rejects a nonexistent local time and uses the earlier instant when clocks repeat a time.

A saved series makes no payment, booking or dispatch commitment. When delivery operations are active, select Quote this visit and submit through the member booking form. The route and date come from the occurrence, and the normal routing, pricing, membership and payment rules apply. A confirmed occurrence links to the original booking. Cancel remaining visits prevents future confirmations. Manage confirmed bookings individually through Requests.

Apply migration 20261218000500_recurring_booking_series to the approved database. If rolling back, preserve series and occurrence links and reconcile any confirmed bookings through their existing records. Capacity reservations, automatic confirmation and recurring billing remain separate work.
