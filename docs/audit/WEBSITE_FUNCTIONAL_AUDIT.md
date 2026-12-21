# Website functional audit

**2026-12-20 UTC · Production 040f588.** Chromium used anonymous contexts at 1440×900, 834×1194 and 390×844. The sample loaded 25 desktop paths and four paths each on tablet and mobile. The browser blocked non-read requests and service-worker installation.

- Home, services, pricing, contact, order, signup, sign-in, recovery, driver application and legal pages rendered on sampled paths. Pricing displays checkout unavailable.
- FAQ and plan comparison redirected to sign-in despite public links. PR #3 rendered both pages on the exact protected Preview with no application session. Fleet returned a 307 sign-in redirect there.
- Dashboard, requests, Fleet and Driver redirected guests to sign-in. /request redirected to /order. /business, /ride and an invented path also ended at sign-in. Their intended public behavior requires focused review.
- Desktop home emitted a 404 for /icons/otw-192.svg. The manifest and service worker referenced missing assets. Historical icons and the existing driver dashboard launch path were restored on development.
- No uncaught page errors, streamed errors or horizontal overflow over one pixel were observed. Interactive controls, keyboard use, accessibility and venue-specific layout checks remain pending.

[Browser observations](evidence/production-040f588-chromium.json) · [Desktop home](evidence/desktop-home.png) · [Mobile pricing](evidence/mobile-pricing.png) · [Tablet sign-in](evidence/tablet-sign-in.png)

## Booking labels and keyboard access

The follow-up live mobile inspection found nine visible booking controls with no associated label or ARIA name. Contact and sign-in inputs had labels in the same sample. Connected visible booking labels to stable IDs, including conditional schedule, benefit and payment controls. The reviewed public-route middleware correction from PR #3 was incorporated into development so the browser could reach the anonymous booking page reliably.

An isolated checkout used a frozen install of the committed dependencies and synthetic anonymous read responses. Eleven affected controls were found by their labels and focused. Switching to scheduled delivery exposed the labeled date and time inputs. All eleven controls were reached by Tab, and no unnamed visible controls remained in that sampled form. [Live before](evidence/booking-labels-production-before.json) and [isolated after](evidence/booking-labels-isolated-after.json).

All 201 unit tests, TypeScript and scoped lint passed in that isolated checkout, with the existing image warning. The separate uncommitted dependency upgrades in the normal worktree triggered React Compiler lint errors and remain outside this change. Screen reader output, color contrast and authenticated benefit/payment branches remain unverified.

## Contact submission feedback

The contact form previously returned no visible feedback for invalid input, allowed primary persistence errors to escape, and read asynchronous search parameters synchronously. The correction uses accessible field and form alerts, retains submitted values on storage failure, shows sending state, and awaits the confirmation parameters.

Three isolated PostgreSQL regressions exercise rejection, save failure followed by recovery, and failure of secondary analytics/lead writes after the primary contact is saved. The [mobile browser evidence](evidence/contact-isolated-browser.json) verifies validation messages, retained text, storage failure feedback and confirmation rendering. This browser run used a dummy database for its failed save and created no production message. Rate limiting, duplicate submission prevention and current hosted authenticated handling require separate checks.

The contact form now keeps a stable UUID across validation and storage errors. Concurrent repeats create one message, lead and event. Saved owner and content must match for a retry, and a subsequent repeat can repair secondary records that previously failed. Five PostgreSQL cases and the mobile browser verify these behaviors. Legacy submissions without an identifier retain compatibility. This does not resolve submission-rate abuse or unsolicited spam.

Contact volume limits now produce a retained-value error before creating any message, lead or analytics event. A matching replay remains eligible at quota. Isolated tests verify this normal server-action behavior. Hosted form interaction under an exhausted quota remains unverified.

## Public FAQ and current discovery postflight

The earlier public-route fix did not supply missing FAQ content. Independent c2d0407 inspection returned HTTP 404 and found no page module. Added the public page with existing product paths, a footer link and sitemap entry. A later browser check correctly rejected its first light-theme gold text at 3.00:1. Scoped dark amber text and focus styling preserve gold in dark mode. Current cc8dea3 passed public HTTP 200, visible headings, keyboard disclosure and mobile width, with computed sample text ratios 6.85 light and 11.59 dark. The inspected [mobile screenshot](evidence/hosted-faq-mobile-cc8dea3.png) includes the normal first-visit cookie banner. Pricing and comparison also rendered without the generic error. Production remains unchanged; these are exact Preview observations.
