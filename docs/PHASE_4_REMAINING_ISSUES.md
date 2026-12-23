# Phase 4 Remaining Issues

## Manual verification still required

- Clinicians and project owners should review the release controls and patient-visible wording before production use. The patient portal now withholds consultation summaries and specialist assessment/recommendation text until an authorized clinician releases them.
- Browser verification covered all six role landings, representative navigation, the Health Worker history refresh, patient OTP login, patient route isolation, and language switching. It did not manually exercise every form, workflow action, export, filter combination, tablet layout, or mobile layout.
- The browser test verified the video authorization/API workflow, not live audio/video media negotiation across external networks.

## External integrations

- SMS was in development mode during tests; a real SMS provider and production delivery credentials still need deployment configuration and a live delivery check.
- External ICE/STUN servers were unavailable. Built-in WebRTC signaling is available, but calls may fail through restrictive NAT/firewall configurations without production ICE/TURN configuration.
- AI connectivity was reachable during this run and the real-image requirements checks passed. Continue to monitor the provider and ensure production credentials, model identity, and provenance are validated in the deployment environment.

## Deployment and technical notes

- Run the existing additive migration command (`npm run migrate` in `backend`) in each deployment before deploying code that reads the patient-release columns. Back up the database according to the existing operational runbook.
- The production frontend build succeeds but emits a bundle-size advisory for a roughly 1.1 MB minified JavaScript chunk; code splitting can be considered separately.
- React Router emits its v7 future-flag advisory in the browser; it did not prevent navigation or refresh in these checks.
- The existing Vite development configuration contains `allowedHosts: true`. It was not changed as part of Phase 4; restrict development-server exposure appropriately and do not treat it as an image/CORS fix.
- The local API was tested with the configured CORS origin. Production Cloudflare Tunnel deployments should keep `FRONTEND_URL` synchronized with the current frontend origin for API/XHR access; the image-resource policy change and release work do not remove ordinary API CORS requirements.

No identified Phase 4 test failures remain after the final reruns. Phase 1–3 functionality, including offline-sync tests, passed in the executed suites.
