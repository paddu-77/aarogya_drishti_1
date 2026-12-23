# Phase 9 — Security Configuration

## Verified configuration properties

- CORS allows configured exact origins and rejects an unapproved test origin; production Compose sets `FRONTEND_URL` to the public frontend origin.
- Caddy routes the same-origin `/api/*` path to the API and redirects public HTTP to HTTPS when the configured domain is reachable and ACME succeeds. Neither TLS issuance nor the public deployment was exercised here.
- The frontend and backend example environment files contain placeholders only. Actual `.env` values are excluded from this report.
- OTP development mode was enabled in the local environment and no SMS provider was configured. This is not a production-ready patient login configuration.
- Health reported the local AI endpoint reachable but no external ICE servers. The application reports WebRTC signaling as single-instance in-memory.

## Required production controls

| Area | Release requirement |
|---|---|
| Secrets | Generate unique high-entropy `JWT_SECRET`, `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY`, and `FILE_URL_SECRET`; store them outside source control and restrict access. |
| PostgreSQL | Use a production database endpoint, TLS/network restrictions, least-privilege credentials, connection budget, persistent storage, and monitoring. Keep the port private. |
| CORS | Keep the exact public origin allowlist. Prefer the existing same-origin Caddy route; never use `*`/permissive origin reflection. |
| HTTPS | Configure a real DNS name and reachable ports, verify certificate renewal, redirect, HSTS and browser behavior from outside the host. |
| SMS OTP | Configure a production SMS provider and template/DLT requirements, set development OTP mode off, then verify delivery, throttling and failure handling using a controlled test phone. |
| WebRTC | Configure a STUN service and TURN relay with server-side credentials, test patient/clinician calls across separate networks, and verify short-lived ICE credentials. Do not put TURN secrets in the frontend. |
| Logs | Restrict log access/retention. Current slow-query logging contains only duration and a one-way statement fingerprint; do not log SQL parameters or patient data. |
| Scaling | Video signaling uses single-process memory. Do not run multiple API replicas until shared authenticated signaling/presence is implemented and tested. |

Configuration details and Compose commands remain in [DEPLOYMENT.md](./DEPLOYMENT.md). No credentials or secret values are included here.

