# Performance results

A sequential Chromium smoke sample measured approximate navigation-to-DOM timing including request and redirect overhead. These measurements are not Core Web Vitals or a load test.

| Viewport | Navigations | Minimum | Median | Maximum |
|---|---:|---:|---:|---:|
| Desktop | 25 | 171 ms | 367 ms | 683 ms |
| Tablet | 4 | 172 ms | 308 ms | 514 ms |
| Mobile | 4 | 181 ms | 288 ms | 608 ms |

No horizontal overflow over one pixel was observed. [Browser data](evidence/production-040f588-chromium.json). Local test coverage includes selected concurrent bookings and retries. Isolated load, database query profiling, throttled networks, background job outages and authenticated browser timings remain pending.
