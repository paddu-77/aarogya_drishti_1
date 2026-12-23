# Offline-First Implementation Report

## Result

Improved the existing Phase 3 offline implementation; no duplicate queue or local database was introduced. The supported offline workflow remains limited to authorized Health Worker/Medical Officer registration and oral screening. Existing API calls elsewhere still require a backend connection.

The root cause is documented in [OFFLINE_ROOT_CAUSE_REPORT.md](./OFFLINE_ROOT_CAUSE_REPORT.md).

## Changes made

- **Application shell:** Vite now emits `offline-precache-manifest.json` listing generated JavaScript, CSS, lazy route chunks, and bundled static assets. The existing worker caches this manifest’s assets plus the application shell during install. Same-origin app assets are served from cache after first successful installation; nested navigation falls back to cached `index.html`. Google Fonts requests are runtime-cached when the network returns them; browser verification found three cached Google Fonts CSS/font resources. System font fallback remains available.
- **Registration/readiness:** Service-worker registration now works when the window load event has already fired and exposes active/control readiness to the Sync Centre. The service worker’s cache namespace is fingerprinted from the built asset manifest so each asset-changing release precaches the corresponding new chunks.
- **Offline indicators:** The staff banner and patient portal indicate offline/backend-unavailable state. The sync dashboard now distinguishes pending patients, screenings, photos, server-confirmed syncs, and failed/conflict records, and retains per-job retry and last-check information.
- **Local screening:** The existing encrypted draft workflow now switches to offline mode immediately on the browser `offline` event. Registration and screening continue through the existing local outbox/draft mechanism, and the UI explicitly shows **Saved Locally · Pending Sync** and **Pending AI Analysis**.
- **Session handling:** Restored sessions now require unexpired JWT claims matching the saved user and role. A running session is cleared at token expiry. Logout clears local auth state immediately and attempts server revocation with a bounded timeout. No passwords or OTPs are added to IndexedDB.
- **Backend reachability:** Added a lightweight `/api/health/live` readiness endpoint that checks PostgreSQL without probing AI/SMS/video integrations. Sync now requires this actual backend/database check; `navigator.onLine` alone does not mark the API available.
- **Dependency retries:** Screening jobs waiting on a failed local patient registration remain retryable. Once the patient sync succeeds, its dependent screening job is reset for automatic processing.

## Existing behavior preserved

- AES-GCM encrypted IndexedDB stores, account/role ownership checks, local patient cache, draft store, and the existing composite outbox are reused.
- Photos remain Blob values, not base64 strings, and are removed from local job data only after the image API acknowledges the upload.
- Patient, consent, screening, habit/symptom, and image uploads continue through authenticated existing APIs with their client UUID idempotency keys.
- AI is not run offline and no AI result is fabricated. A queued screening’s AI step is attempted only during server synchronization; server-side analysis remains advisory and clinical review is unchanged.
- Existing account/role conflicts are preserved rather than silently overwritten.
- No migration or destructive database operation was made.

## Changed files

- `frontend/vite.config.js`
- `frontend/public/sw.js`
- `frontend/src/services/registerSW.js`
- `frontend/src/services/offlineStore.js`
- `frontend/src/services/AuthContext.js`
- `frontend/src/services/syncEngine.js`
- `frontend/src/components/OfflineBanner.js`
- `frontend/src/pages/patient/PatientLayout.js`
- `frontend/src/pages/NewScreeningPage.js`
- `frontend/src/pages/SyncCenterPage.js`
- `frontend/src/pages/SyncCenterPage.css`
- `frontend/src/translations/modules/offline.js`
- `frontend/src/translations/modules/capture.js`
- `backend/app.js`

## Verification summary

- Production build completed, generating a manifest with **86 assets**; all 86 paths existed in the output.
- Browser verification: production app loaded online; service worker controlled the page; the asset cache contained 86 assets including patient/screening lazy chunks; an offline reload of `/screening/new` rendered the app shell at that nested route.
- `npm run check:i18n`: passed, **929 static keys**, English and Telugu complete.
- `npm run test:requirements`: **197 passed, 0 failed**.
- `npm run test:auth`: **242 passed, 0 failed**.
- `npm run test:offline-sync`: **14 passed, 0 failed** against PostgreSQL and authenticated API synchronization.
- `/api/health/live`: returned `status=ok`, `database_connected=true`.
- `node --check` passed for the plain JavaScript service worker, sync engine, offline store, and registration module. JSX modules were validated by the successful Vite build.

The browser check was unauthenticated, so it verifies shell/cache behavior only—not an authenticated offline registration or screening. See [OFFLINE_SYNC_TEST_REPORT.md](./OFFLINE_SYNC_TEST_REPORT.md) for scenario-by-scenario evidence and gaps.
