# Operational booking verification

Keep operations off in production until separately authorized. Test the enabled paths only against an isolated PostgreSQL database with synthetic users, intercepted HERE, Stripe and notification calls, and no production credentials.

## Configuration and compatibility

Operational routing reads server-only HERE_API_KEY and OTW_DISPATCH_BASE_LAT and OTW_DISPATCH_BASE_LNG. The base represents a planned vehicle origin and return point. Use the actual operating base in each authorized environment. No new migration is required. These changes use DeliveryRequest.quoteBreakdown and the existing unique user and idempotency key pair.

- Standard operational orders require a UUID Idempotency-Key header. Form actions use bookingId. Reuse the same value on transport retries. Conflicting reuse returns an error. A fresh form creates a new key. Check recent requests after a reload before resubmitting.
- The membership quote endpoint needs pickupAddress, dropoffAddress and one intermediateAddresses entry per extra stop in travel order. Pass the returned travelMinutes and signed quoteToken back unchanged. The scheduled start must remain in the future. Accepting the same signed quote deduplicates by quote ID regardless of browser retry keys. Quotes expire in 20 minutes. Earlier token versions require a new quote.
- Redeploy API and clients together. Configure a dedicated SERVICE_MILES_QUOTE_SECRET consistently across instances. Treat tokens as private because they contain addresses. Do not capture tokens, route URLs, access keys or customer addresses in logs.
- HERE address results must resolve to a house number or place with a query score of at least 0.85 and no tie. This is an initial matching threshold. Verify representative apartments, businesses and rural addresses with authorized test data before rollout. Verify the canonical addresses shown in the calculator. Check that the service region and pricing policy permit the route before commercial launch.

## Cost and settlement boundaries

The road snapshot records estimated outbound, each service leg and return distances in meters and duration in seconds. The fee tariff uses service miles only. Mayne Miles uses rounded-up service travel minutes and the existing plan rules. Positioning is recorded separately for cost analysis. The planning duration includes existing stop and handling allowances. Do not add those allowances a second time. No collected revenue, actual vehicle mileage or realized profit is implied by a quote.

A 422 requires address review. A 503 requires checking provider availability, key and base configuration. Do not substitute a manually entered fee or a straight-line distance. Inactive order intake can still record a preliminary estimate. Missing delivery notifications need separate reconciliation. Duplicate prevention alone cannot recover an interrupted send.

## Validation and rollback

Run tests/booking-road.integration.ts with the repository integration configuration against the dedicated test socket or CI service. Verify one order and debit under concurrent acceptance, one acknowledgment, no provider fallback on failed routes, ordered via points and replay after an outage. Follow with desktop and mobile browser checks and a sandbox payment. During rollback, pause new operational intake, preserve existing requests and ledger entries, and roll clients and endpoints back together. Never revert to browser-priced operational checkout. Reconcile pending provider attempts before reopening.
