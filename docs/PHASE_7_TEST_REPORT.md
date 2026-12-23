# Phase 7 Test Report

## Automated regression results

All suites below were run against the current backend on an isolated local port. Tests use synthetic records and do not reset or truncate the database.

| Suite | Result |
|---|---:|
| `npm test` (smoke workflow) | 35 passed, 0 failed |
| `npm run test:auth` | 242 passed, 0 failed |
| `npm run test:requirements` | 180 passed, 0 failed |
| `npm run test:e2e` | 23/23 steps passed |
| `npm run test:coordination` | 96 passed, 0 failed |
| `npm run test:offline-sync` | 14 passed, 0 failed |
| **Total** | **590 passed, 0 failed** |

The E2E test was rerun after fixing it to honor `TEST_BASE` and search for available appointment slots on separate future days; its complete clinical workflow, release controls, appointment/video scenario, and audit assertions passed. The AI response for the synthetic image was `IMAGE_INSUFFICIENT`; it was stored as an advisory result and was not treated as a diagnosis.

## Other validation

- Backend `node --check`: all changed backend JavaScript files passed.
- Frontend translation check: passed; 916 static keys used.
- Frontend production build: passed; Vite transformed 1,002 modules.
- Month formatter: English and Telugu locale output and invalid-value fallback checked.
- API health: PostgreSQL connected, migrations applied, and AI endpoint reachable.
- Browser: patient dashboard and Telugu empty screening state checked; local same-origin API proxy succeeded.

## Initial stale-server run

An initial run against the pre-existing default-port server reported failures in the smoke and E2E workflows. The E2E runner did not honor `TEST_BASE`, and it reused appointment dates/slots that could be exhausted by prior synthetic runs. Both fixture issues were corrected. Rerunning the smoke suite and complete E2E workflow against the current isolated backend passed. No tests were removed or weakened.

## Build warning

Vite reports that the minified JavaScript chunk is larger than 500 kB. This is a bundle-size warning; the build completed successfully and code-splitting was not part of this phase's scope.

## Manual checks outstanding

- Run authenticated visual navigation for all five staff dashboards against the final deployment.
- Verify production CORS and API URL settings using the actual deployed frontend/backend domains.
- Obtain native-speaker clinical terminology review for Telugu labels.
