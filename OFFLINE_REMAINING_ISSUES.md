# Offline-First Remaining Issues

## Manual verification blockers

- No authorized synthetic staff session was used in the browser. The real offline registration → screening → photo capture → IndexedDB persistence → automatic upload flow remains unverified end-to-end.
- No real Android device or physical camera was available for Wi-Fi/mobile-data interruption, PWA installation, camera permission, app close/reopen, and retry testing.
- Backend-down-while-internet-is-up and backend recovery with a queued browser job were not simulated end-to-end.
- Cross-device update/version conflicts are not implemented for offline patient edits. Patient profile edits remain online-only; existing UUID ownership conflicts are tested.

## Known scope and behavior

- Only Health Worker/Medical Officer patient registration and screening workflows have offline write support. Appointment booking, portal actions, and other API-dependent operations still need a backend; they can still show the network error.
- The patient list/search cache is populated by prior successful online patient searches. Offline users cannot search records that were never cached.
- External Google Fonts are cached when fetched successfully while online; if unavailable or not previously cached, the app uses local/system font fallbacks.
- Browser offline mode is supported only in secure contexts (HTTPS or localhost) with IndexedDB and Web Crypto.
- Offline authentication is a previously saved session only. New account creation, password/OTP login, password change, or server-side revocation cannot occur offline.
- Sync requires the readiness endpoint and actual authenticated API responses. The health check does not itself mark any record as synced.
- AI analysis waits until synchronization reaches the backend; SMS and live video are not provided offline.
- If a session is revoked server-side while the device is offline, the revocation is not known until reconnect; the locally saved JWT is still bounded by expiry.
- Queue/draft data is retained encrypted after logout so it is not silently lost. This is not a defense against a compromised or unlocked browser profile.

## Verified

- Production build and generated asset manifest: 86 assets, all present.
- Service worker controlled the production browser; nested app shell reload worked offline.
- Translation validation: passed, 929 static keys.
- Requirements regression: **197 passed, 0 failed**; authentication regression: **242 passed, 0 failed**.
- Authenticated API/PostgreSQL offline sync tests: **14 passed, 0 failed**.
- Readiness endpoint confirmed PostgreSQL connectivity.

See [OFFLINE_SYNC_TEST_REPORT.md](./OFFLINE_SYNC_TEST_REPORT.md) for the complete scenario matrix.
