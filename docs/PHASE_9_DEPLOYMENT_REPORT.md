# Phase 9 — Deployment and Configuration Report

## Existing deployment architecture

The project already contains a Docker Compose deployment with PostgreSQL 16, a Node 24 API, an Nginx-served Vite PWA, and Caddy for public TLS and reverse proxying. PostgreSQL and the backend are on an internal network; Caddy is the only service that publishes the public HTTP(S) ports. Database, uploads and Caddy state use persistent volumes.

Production `/api` and the frontend are served through the same public origin. Backend CORS uses an exact `FRONTEND_URL` allowlist. In development, Vite proxies `/api` to the configured backend; changing tunnel URLs should be handled through that proxy and explicit development host configuration, not wildcard CORS or `allowedHosts: true`.

## Verification performed

- Local backend health returned HTTP 200, database connected, all **10/10** migrations applied, and the configured AI endpoint reachable by its health `HEAD` probe. This does not constitute a real production deployment or prove an image analysis request in production.
- Exact-origin CORS preflight accepted the configured origin; a separate unapproved origin received no `Access-Control-Allow-Origin`.
- The existing Compose, Caddy, Nginx, deployment and backup configuration was inspected. No deployment, migration, backup, restore, or destructive operation was run.
- A local environment readiness check found the current setup is development-mode, not production-mode; no SMS provider or STUN/TURN configuration was present. Secret values were not printed.

## Production status

**Not deployed.** A verified production domain, production secret store, production database, real SMS credentials, STUN/TURN service, and external TLS/API checks are not available in this workspace. The current local JWT secret did not meet the 32-character production check; it must be replaced with a unique random production secret. Do not copy development `.env` values into production.

See [PHASE_9_SECURITY_CONFIGURATION.md](./PHASE_9_SECURITY_CONFIGURATION.md), [PHASE_9_BACKUP_GUIDE.md](./PHASE_9_BACKUP_GUIDE.md), and [PHASE_9_REMAINING_ISSUES.md](./PHASE_9_REMAINING_ISSUES.md) for release gates.

