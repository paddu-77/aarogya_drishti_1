# Offline-to-Online Synchronization Acceptance Test Report

**Test date:** 2026-11-05  
**Scope:** Authenticated Health Worker browser workflow, offline persistence, automatic synchronization, PostgreSQL integrity, API-outage recovery, and local session isolation.  
**Data:** Two synthetic patients and one synthetic illustrative PNG. No existing patient records were changed or deleted.

## Result

The authenticated Health Worker workflow completed in the production-built React app using the existing encrypted IndexedDB, service worker, and sync outbox. The test registered a synthetic patient while offline, captured screening details and consent, uploaded a synthetic image through the existing upload control, saved the screening locally, reloaded while network access was disabled, then restored connectivity. The existing sync engine automatically uploaded the patient and screening workflow. A second synthetic patient created while the API process was stopped was also synchronized automatically after backend recovery.

PostgreSQL verification found one row for each tested client UUID and confirmed the screening, consent, habit, symptom, and image links. Re-running Sync Now did not create duplicates. The test did not use a physical Android device or camera.

## Acceptance steps and evidence

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Authenticate synthetic Health Worker online | **PASS** | Staff login succeeded with the existing Health Worker test account; `/auth/me` returned the authorized role. |
| 2 | Load authorized offline data and session | **PASS** | Production page was controlled by the active service worker. The asset cache contained 86 build assets. The Health Worker session was available for local work. |
| 3 | Disable internet connectivity | **PASS (browser emulation)** | Playwright browser-context offline mode was used. API calls failed with `ERR_INTERNET_DISCONNECTED`, while the app showed its offline banner. This was not a physical Wi-Fi/mobile-data test. |
| 4 | Register a synthetic patient offline | **PASS** | Patient form showed “Saved Locally · Pending Sync”; Sync Center reported one pending patient. PostgreSQL later contained patient `AD-2026-00590` once. |
| 5 | Save details, habits, symptoms, and consent | **PASS** | The offline screening summary showed synthetic demographics, Gutkha, White patches, and the three selected consent purposes. PostgreSQL contained three given consent records with distinct client UUIDs, one habit, and one symptom. |
| 6 | Capture/save screening photograph offline | **PASS via synthetic upload; camera untested** | A synthetic 640×480 PNG was selected through the existing upload control. Frontend quality checks marked it Acceptable. Sync Center showed one pending photograph after saving. No real patient image or physical camera was used. |
| 7 | Complete and save screening offline | **PASS** | Summary displayed Pending AI Analysis and “Save for sync.” The UI confirmed the screening was saved locally and queued for submission to Medical Officer review. |
| 8 | Close/reopen while offline | **PARTIAL** | A full page reload while the service worker was controlling the page restored the app shell and Sync Center. Process termination and relaunch of an installed Android/PWA app were not tested. Browser instrumentation reported `navigator.onLine=true` after reload despite API requests still failing as disconnected; the UI and failed requests confirmed the simulated network outage. |
| 9 | Confirm saved records/photo survive reload | **PASS** | After reload, Sync Center still showed one pending patient, one screening, one photograph, and zero server-confirmed syncs. The retained image was subsequently uploaded successfully. |
| 10 | Restore connectivity | **PASS** | Browser network emulation was restored; `/api/health/live` returned HTTP 200 with PostgreSQL connected. |
| 11 | Verify automatic synchronization starts | **PASS** | The UI transitioned from Pending Sync to Syncing and then Synced without a manual Sync Now action. On backend recovery, the periodic readiness probe initiated sync within the tested interval. |
| 12 | Patient registration reaches PostgreSQL | **PASS** | PostgreSQL contained one row with a client UUID for `AD-2026-00590`; Sync Center displayed the server patient code. |
| 13 | Screening, habits, symptoms, consent, and image reach PostgreSQL | **PASS** | PostgreSQL contained one submitted screening, one Gutkha habit, one White patches symptom, three consent purposes, and one acceptable image at 640×480. |
| 14 | Verify dependencies and foreign keys | **PASS** | Screening `patient_id` matched the patient; the creator and screening worker matched; the image `patient_id` and `screening_id` both matched the linked patient and screening. |
| 15 | Verify repeated sync creates no duplicates | **PASS** | Sync Now was run again after successful sync. PostgreSQL still contained exactly one row for each patient/screening/image client UUID and one row per consent UUID. |
| 16 | Require backend acknowledgement before “Synced” | **PASS** | UI showed Syncing before server record IDs and Synced timestamps appeared. PostgreSQL rows and image acknowledgement existed before the final Synced state; the readiness probe alone did not mark jobs synced. |
| 17 | Internet available, backend unavailable, then recover | **PASS** | The browser remained online while the local API process was stopped; API requests returned connection refused. A second synthetic patient was saved locally. After the API restarted, the periodic probe synchronized it within 65 seconds; PostgreSQL contained one row (`AD-2026-00591`). |
| 18 | Logout, session expiry, and shared-device protection | **PASS with limitation** | An expired JWT `exp` claim was simulated in the browser; reload cleared local auth and returned to login. After a different staff account signed in, offline search for the first synthetic patient returned zero results and “No matching patient saved on this device.” Logout while disconnected cleared local token/user and returned to login. Server-side revocation could not be confirmed while disconnected; the UI warned of this. The token-claim simulation was client-side, not a separately issued signed-but-expired JWT. |

## PostgreSQL evidence

The verification queries were read-only and restricted to the two synthetic test names.

### Offline registration and screening

- Patient: **1 row**, client UUID present; created by the same Health Worker linked to the screening.
- Screening: **1 row**, status `SUBMITTED`; patient foreign key matched.
- Consent: **3 rows** for `CLINICAL_EXAMINATION`, `DATA_PROCESSING`, and `ORAL_PHOTOGRAPHY`; all given with distinct client UUIDs.
- Habit: **1 row**, `GUTKHA`.
- Symptom: **1 row**, `WHITE_PATCHES`.
- Image: **1 row**, `ACCEPTABLE`, 640×480, client UUID present.
- Image foreign keys: patient and screening references both matched; screening referenced the same patient.
- Repeated sync: counts remained one per client UUID.

### Backend recovery

- Second patient: **1 row**, client UUID present after automatic retry.
- No screening was created for the recovery-only registration test.

## Additional issue found and fixed

During the browser run, `GET /api/screenings/ai/status` returned HTTP 500 when the connectivity promise rejected because its `.catch(next)` referenced an undeclared `next` parameter. Updated `aiStatus` in [screeningController.js](./backend/controllers/screeningController.js) to accept Express's `next` callback. After restarting the local test API, the endpoint returned HTTP 200 with its configured/reachable status. No AI response was fabricated, and no claim is made that a clinical AI analysis was produced by this acceptance test.

## Test environment and regression results

- Production frontend build against a temporary local API base: **passed**.
- Final frontend build using the project's configured environment after removing the temporary override: **passed**.
- Service worker controlled the `localhost` origin; **86 precache assets** were available.
- Local readiness endpoint: HTTP 200, PostgreSQL connected.
- Authentication regression: **242 passed, 0 failed**.
- Existing offline API/PostgreSQL synchronization regression: **14 passed, 0 failed** earlier in this task.
- Frontend initially attempted the configured external API origin and the browser reported a CORS preflight failure. For this test only, the production build and local API process used temporary local settings. No `.env` file was opened, printed, or modified. The external tunnel/CORS configuration still needs deployment-owner verification.

## Limitations and remaining manual tests

- Physical Wi-Fi/mobile-data shutdown and Android PWA close/relaunch were not performed.
- The photograph was a synthetic PNG upload, not a camera capture.
- Client expiry was tested by simulating an expired `exp` claim; server JWT expiration and authorization remain covered by the backend authentication suite.
- Logout cleared local authentication, but server revocation could not be confirmed while the browser was disconnected. The app explicitly warned that revocation may remain pending until token expiry or reconnection.
- AI output was not evaluated as part of this acceptance test. Offline AI remained Pending AI Analysis; no predictions or provenance were invented.
- The authenticated Health Worker loaded the existing authorized patient directory to warm application data. No existing patient was used in the test workflow or modified; the directory may have been cached according to the existing encrypted cache behavior.
- The test used a temporary local API URL and CORS origin. Production/tunnel API connectivity must be retested after its CORS allowlist and URL are corrected.
