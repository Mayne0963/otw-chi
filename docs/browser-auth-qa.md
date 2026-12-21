# Isolated mobile authentication verification

`scripts/qa/browser-auth.mjs` checks public pricing, comparison and FAQ pages, FAQ keyboard disclosure and mobile width, then creates a new synthetic customer and exercises dashboard denial, signup, restored session, customer/admin denial, logout, wrong-password rejection and correct login. It ends with logout and saves no passwords or session files.

Use Node 22, the committed pnpm graph, authenticated Vercel CLI 69.4.0 or a subsequently verified compatible version, separately provisioned Playwright **1.60.0**, and installed Google Chrome. Set `OTW_QA_PLAYWRIGHT_MODULE` to the absolute path of that installed Playwright package directory. The runner rejects another Playwright version and records the actual Chrome version. This tooling prerequisite is explicit; automatic browser installation and a CI browser job are not implemented by this change. Application dependencies and the authoritative application lockfile are unchanged.

Before running, use the Neon connector to verify the isolated Auth branch's signup verification emails and webhook are disabled. Confirm its base URL matches the branch Preview's isolated Auth host, and add only the exact immutable Preview origin to its trusted domains. Never broaden production origins or change production Auth. The application database must remain the designated OTW synthetic database and all outbound integrations must be disabled. No recovery email is requested by this run.

Set these nonsecret runner variables: `OTW_QA_VERCEL_CLI`, `OTW_QA_VERCEL_SCOPE`, `OTW_QA_DEPLOYMENT_ID`, `OTW_QA_PREVIEW_URL`, `OTW_QA_EXPECTED_SHA`, `OTW_QA_PLAYWRIGHT_MODULE`, an absolute `OTW_QA_RESULT_FILE` and optionally `OTW_QA_SCREENSHOT_FILE`. Use the full 40-character expected Git SHA. Load credentials without printing them:

```sh
vercel env run -e preview --git-branch otw/customer-acquisition-build-001 --project otw-chi --scope amaris-projects-711b2577 -- node scripts/qa/browser-auth.mjs
```

The runner independently reads authenticated deployment inspection and deployment API metadata. It requires the exact READY OTW Preview ID and hostname, expected development branch, repository and SHA, and Node 22 for every function including middleware. It checks staging provider bindings before opening the browser. It places the Vercel protection credential only on the exact Preview origin and fetches with redirects disabled; the browser handles redirect responses as separate requests. All application responses are real provider responses, not mocks. Offline checks cover origin, redirects, source binding and runtime rejection.

Results distinguish failed checks from completed journeys. Exceptions are sanitized because browser errors can quote entered fields. A failed journey attempts normal logout when still on the target origin. A new synthetic identity remains in the isolated tenant for source reconciliation; do not reuse an existing customer's account or reset its password. The FAQ screenshot is taken before any account is created and contains no entered credentials. Password recovery delivery, expiry, other roles, desktop coverage and end-to-end payment entry remain separate acceptance gates.

Route shutdown failures are sanitized inside the callback, not only in the main runner catch. The runner drains outstanding route handlers before closing the browser and treats any routing, teardown or unexpected async failure as failed verification. Do not enable raw Playwright API debugging with authenticated requests. When adding new third-party integrations, capture raw child output privately and emit only the sanitized result artifact; request exceptions may contain complete authentication headers.
