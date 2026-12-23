# Offline Synchronization Test Report

**Date:** 2026-11-03

## Latest focused verification

The following checks were rerun after the role-locked Sync Center changes:

| Command/check | Result |
|---|---:|
| `backend: npm run test:offline-sync` against the temporary API on port 5002 | **14 passed, 0 failed** |
| `frontend: npm run build` | **Passed**; Vite reports the existing ~1.09 MB minified JavaScript chunk advisory |
| `frontend: npm run check:i18n` | **Passed**; all statically used keys have English and Telugu text |
| `node --check` on the service worker and changed backend sync files | **Passed** |

The focused PostgreSQL/API test checks migration presence, concurrent patient/screening/image replay, per-purpose consent replay, creator isolation, and transactional habit/symptom replacement. The test script retains its synthetic patient row and requests soft deactivation. A follow-up aggregate query found two recent `Offline Sync Test` rows and zero active rows. No patient rows were deleted or truncated.

## Suite and end-to-end results from the preceding Phase 3 run

These suites passed before the final role-locked UI and service-worker cache-match refinements; those refinements were then covered by the focused build, translation, syntax, and browser checks above.

| Command | Result |
|---|---:|
| `npm run test` | **35 passed, 0 failed** |
| `npm run test:requirements` | **121 passed, 0 failed** |
| `npm run test:auth` | **222 passed, 0 failed** |
| `npm run test:e2e` | **20/20 steps passed** |
| `npm run test:coordination` | **85 passed, 0 failed** |

The requirements suite exercised configured AI checks; these results do not imply that AI output is clinical advice. Existing advisory disclaimers remain in place.

## Browser and persistence checks

Production-browser checks on localhost exercised offline patient creation, persistence through browser reload, account isolation, recovery after the API was restored, and PostgreSQL confirmation. Five additional pending registrations were retained during an API outage and then synced after recovery; SQL confirmed five distinct client UUIDs. A Medical Officer list request showed the persisted patient when eligible for that workflow. Test patients were retained and soft-deactivated through the application; existing unrelated records were not modified.

The built Sync Center rendered against the temporary local API. An offline reload rendered the app shell and retained IndexedDB data, but its stylesheet request failed despite the stylesheet being present in cache. Before the cache-match change, a direct offline stylesheet fetch returned HTTP 200, indicating the failure was specific to the reload’s cache lookup. The service worker was then changed to match content-hashed assets while ignoring `Vary`, and its cache version was bumped. The browser showed the new cache being created but still activating; the full post-update reload/fetch check did not complete conclusively. Therefore the service-worker change passes build and syntax checks, but a clean offline reload after v2 activation remains a deployment smoke-test item.

## Environment notes

The project’s frontend `.env` currently configures an external tunnel API URL, while the local browser preview runs on a different origin. A browser request using that configuration produced a CORS preflight failure. For the local browser validation, the build was temporarily configured for `http://localhost:5002/api` and the test API allowed `http://localhost:3001`; no project `.env` or global CORS policy was changed. Configure the deployed frontend API URL and backend `FRONTEND_URL` as a matching pair for each environment.

## Data safety

Migration 005 is additive and was applied successfully. Test cleanup used the existing soft-deactivation API. No `DROP`, `TRUNCATE`, or patient-row deletion was run. Synthetic E2E records outside the focused test were left untouched.
