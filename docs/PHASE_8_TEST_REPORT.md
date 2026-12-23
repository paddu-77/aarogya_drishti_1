# Phase 8 — Test Report

## Automated results

All six existing backend regression suites passed against the local development API and PostgreSQL dataset using synthetic test records:

| Suite | Result |
|---|---:|
| `npm test` (smoke) | 35 passed, 0 failed |
| `npm run test:auth` | 242 passed, 0 failed |
| `npm run test:requirements` | 180 passed, 0 failed |
| `npm run test:e2e` | 23/23 steps passed |
| `npm run test:coordination` | 96 passed, 0 failed |
| `npm run test:offline-sync` | 14 passed, 0 failed |
| **Total** | **590 passed, 0 failed** |

The first smoke run exposed four appointment assertions failing because a fixed test hospital/date had accumulated synthetic bookings and exhausted its available slots. The fixture was made unique per run; this does not relax an assertion or alter production behavior. The final rerun passed all 35 smoke checks.

Additional verification:

- `npm run build`: passed; Vite produced the optimized route and chart chunks.
- `npm run check:i18n`: passed; 916 statically used keys found, with English and Telugu entries present.
- `node --check` on the changed backend JavaScript modules: passed.
- Browser: logged-out and Health Worker dashboard views checked at 390/768/1440 px with no horizontal overflow; English/Telugu switch checked; a development-mode patient OTP login reached the patient portal. No OTP value is included in this report.

## Not covered

No real camera/microphone call, cross-network WebRTC, installed-PWA offline drill, production load test, live SMS delivery, production deployment, or restore drill was performed. See [PHASE_8_PERFORMANCE_REPORT.md](./PHASE_8_PERFORMANCE_REPORT.md) and [PHASE_10_REMAINING_ISSUES.md](./PHASE_10_REMAINING_ISSUES.md).
