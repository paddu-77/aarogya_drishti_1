# Offline Synchronization Test Report

## Automated and browser results

| Test | Result |
|---|---|
| Vite production build | Passed |
| Generated offline manifest | 86 listed assets; 0 missing build files |
| English/Telugu validation | Passed; 929 static keys |
| Backend requirements regression | **197 passed, 0 failed** |
| Backend authentication regression | **242 passed, 0 failed** |
| API/PostgreSQL offline synchronization suite | **14 passed, 0 failed** |
| Readiness endpoint | `/api/health/live` returned `status=ok`, `database_connected=true` |
| Production browser, first online load | Passed |
| Service worker active and controlling page | Passed |
| Offline cache contents | 86 build assets, including lazy patient and screening chunks; 3 Google Fonts CSS/font resources cached at runtime |
| Offline reload on nested `/screening/new` route | Passed: cached app shell rendered; because the browser was unauthenticated, the route guard redirected to `/login` |
| Physical Android test | Not performed |

### PostgreSQL synchronization evidence

`backend/utils/offlineSyncTest.js` used generated synthetic data and a valid Health Worker session. It reported:

- Concurrent patient registration retries returned the same patient; PostgreSQL contained exactly one row for that client UUID.
- Concurrent consent requests persisted one row per consent UUID.
- Concurrent screening retries returned the same screening and PostgreSQL contained exactly one screening row for its client UUID.
- Repeated habits and symptoms writes remained atomic.
- Concurrent photograph uploads returned the same image acknowledgement and PostgreSQL contained one row for the image UUID.
- Replaying patient, consent, screening, and image UUIDs under a different staff account was rejected with `SYNC_ID_CONFLICT`.
- The test retained and deactivated its synthetic patient; it did not delete it or truncate data.

These are API/idempotency and PostgreSQL tests performed while connected. They do **not** simulate a browser losing connectivity and later uploading an IndexedDB outbox.

## Required scenario checklist

| Scenario | Evidence / status |
|---|---|
| A. First online application load | Production browser loaded the application. |
| B. Disable network | Browser automation set the page context offline; `navigator.onLine` became false. |
| C. Reload cached app | Offline navigation to `/screening/new` rendered the cached application shell; the unauthenticated route guard redirected to `/login`. |
| D. Valid existing offline session | Not tested; browser session was unauthenticated. Session expiry/role checks were implemented and build-validated. |
| E. Register synthetic patient offline | Not run end-to-end in browser. Existing local patient queue path remains; API synchronization is covered separately. |
| F. Complete a screening offline | Not run end-to-end in browser. |
| G. Capture and save a photograph offline | Not run; no physical camera/device test. Existing Blob draft/outbox flow remains. |
| H. Verify all data locally | Not run with authenticated browser data. |
| I. Close/reopen while offline | Not run as a separate browser/device lifecycle test. |
| J. Pending records persisted across restart | Not run with authenticated offline jobs. |
| K. Restore internet | The browser context was returned online after offline-shell verification. |
| L. Automatic outbox sync | Engine trigger, backend readiness check, and queue logic were build-validated; no offline-created browser job was available to observe syncing. |
| M. Patient and screening in PostgreSQL | Confirmed by authenticated synthetic API suite, not by an actual browser offline-to-online run. |
| N. Photograph upload | Confirmed API endpoint idempotency and PostgreSQL persistence using a synthetic image. Offline Blob retention/acknowledgement was not browser-tested. |
| O. No duplicate records after retry | Confirmed for concurrent patient, consent, screening, and image UUID requests in PostgreSQL. |
| P. Backend downtime while internet works | Not simulated end-to-end. Readiness endpoint success was tested; offline/degraded logic is implemented. |
| Q. Backend recovery and automatic retry | Not simulated end-to-end. Exponential backoff and online-trigger logic were inspected and retained. |
| R. Conflict handling | Different-account UUID replay conflict confirmed. Cross-device concurrent edit/version conflicts are not implemented for offline edits; edits are not queued offline. |
| S. Logout and different-user access | Not tested in browser. Local session now expires/clears; offline data remains encrypted and account/role scoped. |
| T. Real Android transitions | Not performed. |

## What “Synced” means

The UI marks a patient or screening job **Synced** only after successful authenticated API acknowledgements and completion of its queued steps, including image upload and submission where applicable. A photograph’s local Blob is dropped from the job only after its upload API returns an image record. `navigator.onLine` or the health probe alone never marks records synced.

## Remaining manual test

Use an authorized synthetic Health Worker on a real Android device or supported browser:

1. Sign in online once and wait for the Sync Centre to report the service worker ready.
2. Visit patient search and the screening wizard while online so patient records and route assets are cached.
3. Disable Wi-Fi and mobile data; reload the app and confirm the offline banner.
4. Register a synthetic patient, grant consent, finish a screening, and capture/select a synthetic test photo.
5. Save for sync; close/reopen offline and verify local job counts and previews.
6. Restore network, confirm Syncing then server-confirmed Synced, and verify PostgreSQL records and photo.
7. Repeat sync/retry, test backend downtime/recovery, logout, and sign in as another test account to verify isolation.
