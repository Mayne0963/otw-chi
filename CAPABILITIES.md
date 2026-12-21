# Capability register
Initial source review at 2bbab95. Each row assigns its status to the listed scope as a whole. Split rows as evidence advances. Missing means no integrated implementation located yet. Recheck during manual review.

Status vocabulary is Missing, In development, Implemented, Tested, Staging verified, Production deployed, Commercially active. Track deployment and activation independently with revision, environment and evidence. No live state inferred here.

| Scope | Status | Evidence or gap |
|---|---|---|
| Customer auth, registration, business profiles and role access | In development | lib/auth, BusinessMembershipProfile. Verify tenant isolation |
| Logistics scheduling, courier, catering, shopping, errands, multi-stop and proof | In development | DeliveryRequest, request-stops, receipts. Verify fulfillment by type |
| Recurring bookings and route consolidation | In development | opportunity frequency and optimize-stops exist. Need occurrence and capacity tests |
| Concierge personal and business assistance, accounts, dedicated windows, recurring arrangements and employee benefits | In development | OtwTrueEmployeeBenefitYear. Verify entitlement limits and scheduling |
| Courtesy dealer, mechanic and contracted shared shuttles | Missing | Ride availability alone cannot prove shared routing |
| Workforce employers, staffing agencies, sponsored shifts, recurring commutes and transport memberships | Missing | Need roster, capacity and sponsorship workflow |
| Fleet recruitment, onboarding, availability, dispatch and performance | In development | DriverApplication, DriverProfile, DriverAssignment, telemetry |
| Vehicle inspections, non-maintenance operating costs and expansion | Missing | No inspection, general fleet expense, or expansion workflow yet |
| Individual purchases, payment recovery, refunds and reconciliation | In development | delivery-submit, delivery-payment, refunds, Stripe webhook |
| Personal and business memberships, upgrades, renewals, cancellations, recurring billing and consolidated invoices | In development | billing actions, subscriptions, invoice requests and overage periods |
| Custom contracts and electronic acceptance | In development | Versioned membership agreements and owner acceptance verified. General custom service contracts and full lifecycle remain open. |
| Mayne Miles credits and transaction history | In development | ServiceMilesWallet and ledger. Verify renewal and replay |
| Referral rewards and customer lifetime value | Missing | Need attribution and reconciled cohorts |
| Road estimates and margin calculation | In development | otw-profit-routing and engine. Planning fallback and fixed buffer require separate binding quote validation |
| Industry pages, SEO, instant estimates, savings calculators, lead capture and qualification | In development | marketing, api/otw/estimate and leads. Verify conversion journeys |
| Acknowledgments, preliminary proposals, recurring recommendations, membership conversion and follow-ups | In development | otw-sales-messages and opportunity logic. In-account recurring business proposals verified in staging; email and other lifecycle delivery remain open |
| Consultation scheduling, referral campaigns, feedback, renewal reminders, reengagement and internal opportunity alerts | Missing | Verify each trigger against existing automation and email services |
| Command collections, contracted MRR, projections, expenses, gross and operating profit, driver pay, outstanding invoices and pipeline | In development | otw-revenue-engine, analytics, earnings. Reconcile source definitions |
| Command vehicle profitability, acquisition cost, retention, membership metrics, route efficiency, capacity, utilization, alerts and expansion | In development | partial inputs only. Require supported recommendations |
| Independent activation and nonbinding intake | In development | featureFlags and separate delivery and membership environment gates. Need division controls |
| Admin database status authorization | Tested | Seven mocked route cases in lib/admin-migrate.test.ts. Read-only page needs browser verification |
| Admin receipt export and summary endpoints | Missing | Both routes explicitly return 404 |
| Native account binding and verified partner claims | Tested | tests/identity.integration.ts on isolated PostgreSQL with simulated sessions. Live provider behavior unverified |
| Consumer plan selection and price validation | Tested | 13 checkout cases against migrated PostgreSQL with simulated Stripe. Sandbox settlement pending |
| Stripe signed webhook retry, deduplication, billing sync and renewal rollover | Tested | tests/stripe-webhook.integration.ts on PostgreSQL with SDK test signatures, simulated Stripe reads and Zapier. Historical reconciliation and sandbox journeys pending |
| Delivery checkout, return verification, miles settlement and cancellation credits | Tested | tests/delivery-payment.integration.ts covers 13 isolated cases with simulated provider calls. Paid card refunds, browser and Stripe sandbox verification remain open |
| Zapier intake and order webhook transport privacy | Tested | 12 mocked fetch cases in lib/services/zapier.test.ts. Per-destination delivery tracking, durable replay and provider verification pending |
| Public intake size enforcement, rejection handling and log redaction | Tested | Six mocked route cases in lib/automation/intake-route.test.ts. Duplicate form submissions and provider delivery still open |
| Operational road routing, tariff snapshots, signed Mayne Miles route acceptance and retry handling | Tested | 11 tests in tests/booking-road.integration.ts on isolated PostgreSQL with simulated HERE and notifications. Live matching, reload recovery with a new form ID, final price presentation, browser and staging checks pending |
| Priority Zero dependency installation and security audit | Tested | Node 22 and pnpm 10.30.2 frozen empty-directory install, full and production audits with zero critical or high, Prisma 7.10.1 migration parity. Neon Auth peers and hosted journeys await staging |
| Neon SDK auth proxy and session response boundaries | Tested | Ten integration cases with installed SDK, simulated upstream and isolated PostgreSQL. Hosted provider lifecycle requires isolated bindings |
| Isolated staging for hosted Auth lifecycle and inactive booking | Staging verified | Vercel aab3cff on dedicated Neon Auth and database. Synthetic signup, login, session restoration, logout, expiry, role denial and nonbinding repeat booking passed. Password recovery delivery and real Stripe test settlement remain open |
| Stripe sandbox subscription invoice settlement and cancellation | Staging verified | Real test invoice and four signed Stripe events through an authenticated relay. One payment and 60-mile grant, cancellation persisted. Hosted Checkout card entry and delivery settlement require further testing |
| Membership Checkout duplicate prevention across checkout entry points | Staging verified | Cross-entry PostgreSQL integration passed. Three parallel hosted API requests returned the same isolated Stripe session. Active subscription and conflicting checkout cases covered by integration tests |
| Stripe webhook cancellation, replacement and late invoice replay | Tested | Signed synthetic events on isolated PostgreSQL in tests/stripe-webhook.integration.ts. Hosted ordering verification pending. |
| Billing refresh and checkout cancellation race | Tested | PostgreSQL reconciliation suite covers stale redirects, ambiguous subscriptions and concurrent cancellation. Hosted verification pending |
| Billing refresh against a genuine sandbox subscription | Staging verified | Verified ACTIVE and CANCELED provider states on aa6159e and confirmed expired checkout did not revive membership or grant miles. |
| Delayed Stripe creation and invoice replay after cancellation | Staging verified | Genuine Stripe-signed sandbox events on protected 72f3ab5 Preview. One 9900-cent payment, zero credit ledger entries and terminal CANCELED state. |

| Partner order activation and same-customer retry | Tested | Isolated PostgreSQL verifies fail-closed intake and one order for concurrent retries. External settlement evidence and hosted partner verification remain open. |

| Inactive passenger and roadside intake | Staging verified | Protected 0429657 Preview recorded separate pending leads, replayed duplicates, rejected native draft creation and created zero orders, payments or wallets. Member quote and submit boundaries verified locally. Existing-order payment and dispatch review pending. |
| Collection on existing orders for inactive programs | Tested | Isolated PostgreSQL and signed Stripe fixtures covered no new card or mile collection, and reconciliation after passenger deactivation. Previously issued provider links require separate shutdown handling. |
| Dispatch authorization and inactive existing orders | Tested | Isolated tests cover blocked assignment and pickup, in-progress continuation, actor authorization and one winner per concurrent order acceptance. |
| One active assignment per driver across dispatch entry points | Tested | Four concurrent isolated PostgreSQL entry points produce one active order, audit row and system message. Capacity returns when the prior order finishes. |
| Legacy lifecycle completion and cancellation accounting | Tested | Shared services cover one earnings accrual, time log closure and one mileage refund under concurrent retries. Historical completion evidence requires separate reconciliation. |
| Administrative delivery completion, cancellation and assignment | Tested | Actual admin server actions verified on isolated PostgreSQL for earnings, role enforcement, refund ownership, and assignment capacity. |
| Driver performance metrics across rating, completion and tier evaluation | Tested | PostgreSQL verifies authorized evaluation, stable counters and exclusion of missing time-log evidence while preserving tier rates and thresholds. |
| Driver payout reservation and Stripe transfer reconciliation | Tested | Isolated concurrent reservation and mocked Connect capability, ambiguous-result and reconciliation cases. Live activation and provider-level verification remain open. |
| Operational booking acknowledgment delivery jobs | Tested | Atomic queue, existing Resend transport, bounded retry and audit tested on PostgreSQL with simulated provider. Hosted inbox receipt still pending. |
| Booking acknowledgment status and operations alerts | Tested | Admin request detail and OTW-OS use the outbox audit records. Isolated PostgreSQL verifies due and review counts, ordering, and safe field selection. Authenticated hosted rendering remains pending. |
| Individual Stripe refund evidence | Tested | Signed events on isolated PostgreSQL record partial refunds once, track failure, and retain account, mode and currency. Hosted Stripe verification, historical reconciliation and authorized refund initiation remain open. |
| Delivery dispute review and recorded refund approval | Tested | Admin authorization, order-total ceiling, evidence version, audit, concurrent review and terminal outcomes verified on isolated PostgreSQL. Provider refund issuance and hosted admin verification remain open. |
| Admin delivery card refund submission and recovery | Tested | Isolated PostgreSQL and simulated Stripe verify an audited, order-bound, one-shot card refund and read-only recovery. Hosted sandbox execution, commercial activation and historical or multi-charge refund reconciliation remain open. |
| Fixed-price business membership test invoice draft preparation | Staging verified | Hosted 3e2367e reviewed a Core request and verified a real sandbox draft, 69900 cents and country US. Failure recovery has local evidence; collection and live activation remain open. |
| Fixed-price business membership agreement publication and electronic acceptance | Staging verified | Hosted 3e2367e verified test publication and owner acceptance. Version, custom scope and isolation variations have local evidence. Live activation remains separately gated. |
| Custom-scope membership agreements | Tested | PostgreSQL verifies versioning, bounded custom price and capacity, expiry and owner acceptance. Hosted custom-scope verification remains open. |
| Fixed-price business test invoice delivery to the owning account | Staging verified | Hosted 3e2367e released one real unpaid sandbox invoice, rendered its provider page and denied another account. Provider recovery variations and collection remain open. |
| Business invoice gross receipt reconciliation | Tested | Signed synthetic Stripe events and isolated PostgreSQL prove partial allocation, out-of-band distinction, scoped event replay and ledger linkage. Actual provider collection, historical and net settlement verification remain open. |
| Recurring service scheduling and per-visit booking | Tested | Isolated PostgreSQL and simulated routing verify finite schedules, daylight saving, cancellation, and quote-bound confirmation once per visit. Hosted verification, capacity reservations and recurring billing remain pending. |
| Shared dispatch eligibility and preferred-driver reservation | Tested | PostgreSQL verifies assignment-path consistency, inactive and busy driver denial, reservation expiry and absence of effects on rejection. Hosted operations and booking-time capacity reservations remain pending. |
| Scheduled booking capacity admission | Tested | Isolated PostgreSQL verifies shared overlap limits, concurrent member, fee and partner requests, cancellation and idempotent replay. Fleet availability and regional allocation remain open. |
| Driver availability and scheduled dispatch coverage | Tested | Administrator actions and dispatch verified on isolated PostgreSQL. Hosted verification and roster-based booking admission remain open. |
| Roster-based scheduled booking admission | Tested | Isolated PostgreSQL verifies continuous driver coverage, concurrent confirmation, replay, the fixed fleet cap and staggered overlaps. Authenticated staging and individual driver allocation at booking remain open. |
| Driver compliance verification and dispatch eligibility | Tested | Isolated PostgreSQL verifies administrator attestation, expiration through service completion, renewal, revocation, replay and assignment denial. Hosted verification and vehicle compliance remain open. |
| Fleet vehicle register, driver assignment and maintenance downtime | Tested | Isolated PostgreSQL verifies administrator access, vehicle uniqueness, transfer conflicts, dispatch blocking, change history and retention of job vehicle identity. Hosted verification and planned maintenance work orders remain open. |
| Fleet maintenance work windows and actual maintenance cost | Tested | Isolated PostgreSQL verifies authorization, downtime overlap and adjacency, retries, completion and cancellation, and cents recorded on completion. Hosted verification and Command expense reporting remain open. |
| Command gross receipts and recorded maintenance costs | Tested | PostgreSQL reconciles explicit live/test modes, legacy unclassified receipts, per-vehicle costs, missing amounts and access denial. Hosted verification and complete operating profit remain open. |
| Command platform refunds and receipt movement | Tested | Succeeded USD platform refund totals use provider-created timestamps and explicit mode. Historical ingestion and fees remain open. |

| Shared booking and action notifications | Staging verified | Root renderer restored. Hosted mobile 2c142b8 displays booking confirmation and no-payment wording after scheduled weekly submission. All four workflows passed. No production release. |

| Configurable preliminary planning assumptions | Tested | Strict server configuration, unchanged defaults, saved snapshot and price-stable retry. Unit and isolated PostgreSQL evidence. Hosted override verification and financial administration remain open. |

| Lead intake qualification trust boundary | Staging verified | Hosted 09054f0 verifies public metadata isolation, source rejection, anonymous denial and authenticated source persistence. Pipeline exclusion has PostgreSQL evidence. Hosted admin rendering remains open. |

| Automatic in-account recurring business proposals | Staging verified | Hosted 89599fb passed 18 mobile checks, replay, reload, anonymous denial and second-account isolation. One saved proposal reconciled to its forecast. Email and custom service agreement/invoice conversion remain open; selected fixed membership invoicing has separate evidence. |

| Preliminary proposal to selected business membership review | Staging verified | Hosted 22be93d passed 26 mobile checks, explicit plan choice, linked intake, replay, changed-plan conflict, customer status and account denial. One pending request reconciled with zero billing effects. Hosted agreement and provider invoice journey pending. |

| Agreement acceptance readability and administrator release history | Staging verified | Hosted 31b9940 passed eight read-only checks with controls off, stable theme contrast, release history and logout denial. |
| Customer invoice access hold presentation | Tested | Three rendering regressions retain agreement history, withhold unavailable payment links and deny anonymous reads. Hosted owning-account hold check remains open. |

| Business invoice sandbox collection and native-event reconciliation | Staging verified | Preview 4f31787: API-driven test Visa collection of 69900 cents, two original signed events and four replays reconcile to one receipt. Independent provider PaymentIntent and captured-charge reads agree. Hosted card entry and unattended callback delivery remain open. |
| Repeatable invoice collection QA harness | Tested | Five offline guard checks cover environment, fixture, event scope, signatures and forwarding. Hosted native collection exercised the harness before the final charge assertion and already-paid guard additions; fresh-fixture rerun of that final version remains open. |
| Node 22 and exact pnpm installation enforcement | Staging verified | e614272 passed fresh CI install and Preview install with actual version output, eight offline QA checks and all four workflows. Effective build uses Node 22; middleware alignment was subsequently verified on cc8dea3. No production settings changed. |

| Explicit Node middleware runtime alignment | Staging verified | cc8dea3 reports Node 22 for middleware and all app functions. Two 27-check mobile password journeys passed; production project settings unchanged. |
| Public FAQ content and discoverability | Staging verified | cc8dea3: public HTTP 200, native keyboard disclosure, mobile width, footer link and sitemap code. Sample text contrast 6.85 light and 11.59 dark. No production release or whole-site accessibility claim. |
| Contained reusable mobile auth QA launcher | Staging verified | Fresh run ID and completed-artifact checks, private child diagnostics and explicit failure states. Actual hosted rerun passed 27 checks; sixteen offline guard checks passed. Pinned external Playwright/Chrome provisioning and unattended CI remain open. |

| Leased synthetic first-party booking and collection | Tested | Normal pricing, signed member/nonmember booking, replay across holds, synthetic actor restrictions, Preview-only checkout redirects and dispatch closure passed locally. Full 254-unit/173-integration and sixteen offline guards passed. Hosted card-entry journey remains open; no test flag or commercial activation enabled. |
