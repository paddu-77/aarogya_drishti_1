# Phase 7 Remaining Issues

## Deployment configuration

- The current browser session exposed that Tunnel hostnames can drift from `VITE_API_URL` and the backend's exact `FRONTEND_URL` allowlist. Vite development mode now uses a same-origin API proxy, but production must still set the exact active frontend origin(s) and API URL.
- Do not replace the origin allowlist with wildcard CORS. Revalidate it after a Tunnel hostname or deployment-domain change.

## Manual verification

- Complete authenticated visual dashboard navigation for Health Worker, Medical Officer, Specialist, Patient Navigator, and District Admin on the deployment environment. Their role authorization and count scoping passed automated tests.
- Have a Telugu-speaking clinician review clinical terminology. Automated key/placeholder validation verifies completeness, not medical translation quality.
- Verify dashboard refresh, loading, empty, retry, and error states under real deployment latency and API failure conditions.

## Existing technical observations

- The production frontend bundle is over Vite's 500 kB chunk warning threshold. The build succeeds; code-splitting remains a separate performance task.
- SMS is in development mode, and external STUN/TURN is not configured according to the health check. These do not prevent dashboard verification but remain deployment limitations.
- The external AI service returned `IMAGE_INSUFFICIENT` for a synthetic test image. This was stored and passed through as advisory; no diagnosis was invented.

No Phase 8 work was started.
