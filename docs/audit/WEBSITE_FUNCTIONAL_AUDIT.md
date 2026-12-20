# Website functional audit

**2026-12-20 UTC · Production 040f588.** Chromium used anonymous contexts at 1440×900, 834×1194 and 390×844. The sample loaded 25 desktop paths and four paths each on tablet and mobile. The browser blocked non-read requests and service-worker installation.

- Home, services, pricing, contact, order, signup, sign-in, recovery, driver application and legal pages rendered on sampled paths. Pricing displays checkout unavailable.
- FAQ and plan comparison redirected to sign-in despite public links. PR #3 rendered both pages on the exact protected Preview with no application session. Fleet returned a 307 sign-in redirect there.
- Dashboard, requests, Fleet and Driver redirected guests to sign-in. /request redirected to /order. /business, /ride and an invented path also ended at sign-in. Their intended public behavior requires focused review.
- Desktop home emitted a 404 for /icons/otw-192.svg. The manifest and service worker referenced missing assets. Historical icons and the existing driver dashboard launch path were restored on development.
- No uncaught page errors, streamed errors or horizontal overflow over one pixel were observed. Interactive controls, keyboard use, accessibility and venue-specific layout checks remain pending.

[Browser observations](evidence/production-040f588-chromium.json) · [Desktop home](evidence/desktop-home.png) · [Mobile pricing](evidence/mobile-pricing.png) · [Tablet sign-in](evidence/tablet-sign-in.png)
