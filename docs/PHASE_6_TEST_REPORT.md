# Phase 6 Verification and Test Report

## Automated results

The final regression rerun used the local API on port 5002 and explicit
`TEST_BASE=http://localhost:5002/api` after the browser fixture was created.
The preceding full run on port 5003 had the same passing totals. No database
setup/reset was run.

| Command | Result |
|---|---:|
| `npm test` (smoke) | 35 passed, 0 failed |
| `npm run test:auth` | 230 passed, 0 failed |
| `npm run test:requirements` | 180 passed, 0 failed |
| `npm run test:coordination` | 96 passed, 0 failed |
| `npm run test:e2e` | 23/23 synthetic workflow steps passed |
| `npm run test:offline-sync` | 14 passed, 0 failed |
| Total counted assertions/steps | **578 passed, 0 failed** |
| `node --check` changed backend JS | Passed |
| Frontend `npm run check:i18n` | Passed; English/Telugu parity validated |
| Frontend `npm run build` | Passed; existing large-chunk advisory remains |

`npm run test:e2e` exercised the full synthetic screening workflow, including a
patient and assigned Specialist joining an appointment-linked video session,
signal exchange, role restrictions, result release and offline sync.
`npm run test:requirements` additionally covered TOTP enrollment, QR output,
password reauthentication, recovery codes, replay/rate limits, video-token
scoping, signaling validation, expiry, consent withdrawal, and audit events.
`npm run test:auth` covered patient OTP hash storage, rate limits, expiry,
single-use enforcement, enumeration behavior, session ownership and logout.

## Browser checks

The frontend production build passed. A temporary Vite preview and local API
were started, the API health endpoint returned `status=ok`, database connected
and migrations applied, and a CORS preflight from the preview origin returned
`Access-Control-Allow-Origin` for that origin.

Interactive checks completed:

- Patient OTP login was exercised in the browser in explicitly labelled
  development mode. The synthetic patient reached the patient portal and saw
  the confirmed video appointment.
- Staff sign-in succeeded in the browser. The MFA security page rendered in
  English and Telugu, including the recommendation, current MFA state, and
  enrollment entry point.
- Specialist telemedicine page rendered the synthetic appointment list and
  correctly warned that no STUN/TURN server was configured.
- The patient and Specialist each opened the call UI for the synthetic,
  consented appointment. The app opened the call panel and showed the session
  timer and call controls. A separate non-consented fixture was correctly
  rejected with a clear consent error.

**Live media verification remains incomplete.** In this integrated browser
environment both call panels remained at “Starting…” while awaiting browser
camera/microphone permission; the browser automation runtime did not support
the requested camera/microphone permission grant. No peer media connection
was established. Do not treat API signaling tests or opening the call panels
as proof of browser camera access or cross-network connectivity. Complete the
manual permission and peer-media test on a supported browser/device with
configured ICE infrastructure.

## Actual environment status (safe health fields only)

- Patient OTP: explicitly labelled development mode; no SMS provider connected.
- Staff MFA required-role list: empty, so MFA remains optional by default.
- STUN: not configured.
- TURN: not configured.
- ICE status: unavailable; local-network testing may be possible.
- Signaling storage: single-instance process memory.

No secrets, OTP values, recovery codes, or TURN credentials are included here.
