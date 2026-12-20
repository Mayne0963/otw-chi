# Integration status

| Integration | Current evidence | Outstanding verification |
|---|---|---|
| GitHub | Remote main 040f588, development baseline c8ea6ce and review branch 352b7b6 recorded. Existing CI supplies build, audit and integration evidence. | Repeat on each scoped release. |
| Vercel | Live domain mapped to production dpl_5JZZhXPcC7f35MZ2ZJygXi8w8eac. Guest-route and maintenance Previews are separate. | Authenticate to the exact candidate with isolated provider settings. |
| Neon / Prisma | OTW production previously verified at 52 applied migrations. Disposable local replay of 54 migration files showed no schema drift. | Legacy web access role prevented schema-only branch creation in OTW. |
| Neon Auth | Earlier synthetic staging sign-in, current production sign-in page renders. | Current hosted accounts, expiry and actual controlled recovery delivery. |
| Stripe | Signed local fixtures and prior limited hosted test billing. | Complete current sandbox payment, refund, provider statements and payout checks. |
| Resend | Local outbox with simulated responses. | Controlled inbox receipt and permissions. |
| HERE | Route and quote integration tests with controlled responses. | Current isolated provider call and failure handling. |
| Upstash and jobs | Repository and deployment configuration. | Verify isolation, failure recovery and alert delivery. |
