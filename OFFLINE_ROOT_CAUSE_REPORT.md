# Offline-First Root Cause Report

## Inspection scope

Inspected the existing Vite/custom service worker configuration, IndexedDB implementation, offline outbox and sync engine, Axios request/error handling, staff authentication context, patient form, screening wizard/photo handling, offline banner and sync dashboard, plus the backend synchronization tests and idempotent API flows. The tagged `backend/.env` was not opened.

## Root cause of “Network error: Cannot reach the server”

This application has an offline capability for **specific Health Worker and Medical Officer capture workflows**, not a universal offline API layer. The standard Axios client always sends requests to the API. When an unsupported action or an online-only screen makes a request without a response, `errorMessage()` deliberately returns the generic network message. Offline fallback is implemented only at selected points in `PatientForm` and `NewScreeningPage`; other API-driven pages and actions still require the server.

In the supported capture flow, `navigator.onLine` is only an early hint. The application does fall back on Axios network errors in patient lookup and several screening steps, but the transition is not automatic for every action. Thus an operating system can report online while the backend/tunnel is unavailable, or a request can fail at a code path with no local fallback, and the user sees the network error rather than a local save.

## Findings by subsystem

### Application shell and service worker

- The custom service worker is registered only for production builds; Vite development mode does not register one.
- Its install precache uses `cache.addAll()` for a fixed shell and extracts only URLs present in the generated `index.html`. Vite lazy route chunks are not necessarily referenced by that HTML, and are cached only if previously requested. A never-visited lazy route can therefore fail after an offline reload.
- Navigation fallback uses cached `/index.html`, and activation calls `clients.claim()`, which supports deep-link reloads once the worker is installed and the shell is cached.
- External Google Fonts are not same-origin service-worker assets and are not reliably available offline; system font fallback remains available.
- Registration has no user-visible readiness/controlling confirmation, so the first successful load does not clearly communicate when offline availability is ready.

### Local storage and authentication

- IndexedDB already encrypts outbox jobs, screening drafts, photos, and cached patient records with AES-GCM keys scoped to the current staff ID. Photos are Blob values, not base64 strings.
- The offline store accepts only staff JWTs with matching user ID and role, but its JWT claim check does not validate `exp`. `AuthContext` also restores saved sessions based on token/user presence alone.
- The API interceptor clears the local session and redirects on an authenticated 401. That protects expired sessions online, but it does not establish a safe/explicit offline session-expiry policy.
- Data is not cleared on logout. It remains encrypted and namespaced to its creating account, so another staff account cannot normally read it; the same account can access its pending data after signing back in. This retention behavior needs to be explicit and tested.

### Registration, screening, consent, and photos

- New patient registration can queue locally when offline or when the API request fails with a network error. Patient edits do not have an offline mutation path.
- Screening lookup can use the encrypted patient cache and pending offline patients. Consent, habits, symptoms, and screening state can be captured in a composite local job after the wizard reaches its offline save action.
- The wizard stores drafts/photos only after it has transitioned into offline mode. It can transition on explicit offline status or selected request failures, but it is not a general local-first save mechanism for all fields and steps.
- Photos are encrypted Blobs in IndexedDB and retained in the outbox until the image API returns an acknowledgement. The backend image endpoint receives an idempotency UUID.
- Offline AI is not performed. The UI represents analysis as deferred; the sync job may attempt the configured AI analysis only when synchronized online.

### Synchronization and API

- The existing outbox processes patient jobs before later-created screening jobs, uses UUID idempotency keys, records per-step progress, and uploads through authenticated API calls. PostgreSQL-oriented backend tests exercise replay safety for patients, consent, screenings, habits/symptoms, and images.
- An `online` event starts a forced sync based on `navigator.onLine`, not a separate health probe. The authenticated request is the actual server-availability check; network/5xx failures are retried with bounded exponential backoff.
- The engine runs only for authorized Health Worker/Medical Officer sessions. A failed prerequisite patient job can leave its dependent screening job in a failed state, which may require manual retry rather than automatically following a later patient retry.
- The sync dashboard currently aggregates jobs by state, but does not separately report pending patient, screening, and photograph totals or a backend-confirmed online/offline state.

## Verification state at root-cause phase

No code changes had been made when this report was written. Existing backend `offlineSyncTest.js` covers authenticated API idempotency and PostgreSQL persistence, but does not simulate browser airplane mode, service-worker precaching, encrypted IndexedDB persistence across reloads, Android behavior, or account switching. The implementation and verification reports will distinguish automated evidence from manual checks that cannot be completed in this environment.

## Conclusion

The network error is expected for API-dependent actions without a local fallback; this is not evidence that the existing outbox is missing. The most direct completeness gaps are the partial/local-not-universal workflow, lazy-chunk precaching, offline-session expiry checks, and inadequate type-specific sync status. These will be addressed by extending the existing worker/store/outbox and preserving authenticated, server-confirmed synchronization.
