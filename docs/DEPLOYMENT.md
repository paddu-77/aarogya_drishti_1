# Deployment

Synthetic data only. NOT FOR CLINICAL USE.

## 1. Local development (no Docker)

Requirements: Node 24, PostgreSQL (dev machine uses PostgreSQL 18, binaries in `C:\Program Files\PostgreSQL\18\bin`).

```powershell
cd backend
copy .env.example .env      # fill DATABASE_URL, JWT_SECRET, ...
npm install
npm run migrate             # non-destructive; applies pending database/migrations/*.sql
npm start                   # http://localhost:5001  (GET /api/health)

cd ..\frontend
copy .env.example .env      # VITE_API_URL=http://localhost:5001/api
npm install
npm start                   # http://localhost:3000
```

`npm run setup-db` is DESTRUCTIVE (drops every table, loads demo data). Use it only on a new, empty database.
Never run it against a database that holds data you want to keep.

## 2. Docker Compose (production stack)

Services (all on one private network; only Caddy publishes ports):

| Service    | Image                                  | Purpose |
|------------|----------------------------------------|---------|
| `postgres` | `postgres:16-alpine`                   | Database, volume `pgdata` |
| `backend`  | `Dockerfile.backend` (node:24-alpine)  | API on 5001; runs `node utils/migrate.js && node app.js`; volume `uploads` |
| `frontend` | `Dockerfile.frontend` (nginx unprivileged) | Built PWA on 8080 (`deploy/nginx.conf`) |
| `caddy`    | `caddy:2-alpine`                       | HTTPS on 80/443, `/api/*` -> backend, rest -> frontend (`deploy/Caddyfile`) |

### Steps

1. Server with Docker Engine + Compose v2. DNS `A`/`AAAA` record for your domain points at it; ports 80 and 443 open.
2. Configuration:
   ```bash
   cp deploy/compose.env.example .env          # DOMAIN, ACME_EMAIL, POSTGRES_* (compose interpolation)
   cp backend/.env.example backend/.env        # app settings (see "Environment variables")
   ```
   `DATABASE_URL`, `NODE_ENV`, `PORT`, `TRUST_PROXY`, `PATIENT_OTP_DEV_MODE` and `FRONTEND_URL` in `backend/.env` are
   overridden by `docker-compose.yml`. `POSTGRES_PASSWORD` goes into a URL, so use letters/digits only
   (`openssl rand -hex 24`).
3. Build and start:
   ```bash
   docker compose build
   docker compose up -d
   docker compose ps                     # all services "healthy"/"running"
   curl https://$DOMAIN/api/health       # {"status":"ok","database":"connected"}
   ```
4. Fresh, empty database only: load the synthetic demo data once (DESTRUCTIVE, drops all tables):
   ```bash
   docker compose run --rm backend node utils/setupDatabase.js
   ```
   On every later start the backend applies only pending migrations.
5. Change the demo passwords (`Demo@123`) or deactivate the demo accounts before real users get access.

`VITE_API_URL` is baked into the frontend bundle at build time (default `https://$DOMAIN/api`). After changing the domain, run
`docker compose build frontend && docker compose up -d frontend`.

The production layout serves the browser app and `/api` from the same public origin through Caddy, so production browser
requests do not need a permissive cross-origin policy. `FRONTEND_URL` is kept as an exact-origin backend allowlist.
For local/tunnel development, Vite proxies `/api` to `VITE_API_PROXY_TARGET`; add only the exact development tunnel
hostname to `VITE_DEV_ALLOWED_HOSTS` when the Vite version's host checks require it. Do not use wildcard origins or
`allowedHosts: true`.

### Building images individually

```bash
docker build -f Dockerfile.backend -t aarogya-backend .
docker build -f Dockerfile.frontend --build-arg VITE_API_URL=https://example.org/api -t aarogya-frontend .
```
The build context is the repository root (the backend image needs `database/` for migrations). `.dockerignore` keeps
`node_modules`, `.env` files, `backend/uploads`, `backups` and `dist` out of the images.

## 3. TLS with Caddy

- Caddy gets and renews certificates for `DOMAIN` automatically (ACME HTTP-01/TLS-ALPN-01). Certificates are kept in
  volume `caddy_data`; do not delete it or you may hit Let's Encrypt rate limits.
- HTTP is redirected to HTTPS. Caddy adds `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
  Only enable HSTS on a domain that will stay on HTTPS (all subdomains included).
- `DOMAIN=localhost` gives a certificate from Caddy's internal CA (browser warning). Avoid this on a developer machine:
  HSTS for `localhost` makes the browser force HTTPS for every localhost port, including the Vite dev server.
- Different ports (e.g. other software on 80/443): set `HTTP_PORT`/`HTTPS_PORT` in `.env`. Automatic public certificates
  still require that the internet reaches the server on 80/443.
- Backend runs with `TRUST_PROXY=1` (one proxy hop: Caddy) so client IPs used for OTP rate limiting are correct.
- nginx (behind Caddy) serves `index.html`, `sw.js` and `manifest.webmanifest` with `Cache-Control: no-cache`,
  `/assets/*` with `max-age=31536000, immutable`, falls back to `index.html` for client routes, and sets CSP,
  `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (camera allowed for self).
  The CSP `connect-src 'self'` and `img-src 'self'` assume the API is on the same origin; if it is separate,
  add its exact origin to both directives (avoid a wildcard).

## 4. Environment variables (backend/.env)

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | yes | Set by compose. Local: `postgresql://user:pass@localhost:5432/aarogya_drishti` (URL-encode `@` as `%40`). |
| `PORT` | no | Default 5001 (compose sets it). |
| `NODE_ENV` | prod | `production` (compose sets it). Disables OTP dev mode. |
| `TRUST_PROXY` | prod | `1` behind Caddy/nginx (compose sets it). |
| `JWT_SECRET` | yes | 32+ random bytes. Changing it logs everyone out. |
| `OTP_HASH_SECRET` | prod | Separate random secret for OTP hashes (falls back to `JWT_SECRET`). |
| `DATA_ENCRYPTION_KEY` | prod | Random key for encrypting sensitive fields, if enabled in your build. Back it up separately from DB backups; data encrypted with a lost key cannot be recovered. |
| `FRONTEND_URL` | yes | Exact browser origin for CORS, e.g. `https://aarogya.example.org` (compose sets it from `DOMAIN`). |
| `DB_POOL_MAX` | no | PostgreSQL pool size (default 10). Set based on the database's connection budget and API replica count. |
| `DB_SLOW_QUERY_MS` | no | Slow-query warning threshold in milliseconds (default 250). Logs duration and a one-way SQL fingerprint only; SQL text and parameters are not logged. |
| `SMS_PROVIDER` + `MSG91_*` or `TWILIO_*` | prod | Needed for patient OTP login. |
| `PATIENT_OTP_DEV_MODE` | - | `false` in production (compose forces it). |
| `OTP_TTL_SECONDS`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_PER_HOUR`, `OTP_MAX_PER_IP_PER_HOUR`, `OTP_MAX_VERIFY_ATTEMPTS`, `PATIENT_SESSION_EXPIRES` | no | OTP limits, see `backend/.env.example`. |
| `ORAL_API_URL`, `ORAL_API_KEY`, `ORAL_API_MODE`, `ORAL_API_IMAGE_FIELD`, `ORAL_API_KEY_HEADER`, `ORAL_API_KEY_PREFIX`, `ORAL_API_TIMEOUT_MS` | for AI | Without them analyses are stored as FAILED; screenings are kept. |
| `VIDEO_PROVIDER`, `VIDEO_PROVIDER_KEY` | no | Video consultations run in demo mode without them. |

Generate secrets: `openssl rand -base64 48` (Linux) or
`[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))` (PowerShell 7).

## 5. Production checklist

- [ ] `NODE_ENV=production`, `PATIENT_OTP_DEV_MODE=false` (check the startup log has no "PATIENT_OTP_DEV_MODE is on" warning).
- [ ] Strong, unique `JWT_SECRET`, `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY`; stored in a password manager/secret store, not in git.
- [ ] `POSTGRES_PASSWORD` strong and URL-safe; PostgreSQL port not published.
- [ ] SMS provider configured and a real OTP received on a test phone (no "SMS not configured" warning at startup).
- [ ] `ORAL_API_*` set; one test screening analysed successfully.
- [ ] `FRONTEND_URL` equals the public origin exactly (scheme + host, no trailing slash); frontend built with matching `VITE_API_URL`.
- [ ] `TRUST_PROXY=1`, HTTPS works, `http://` redirects, HSTS header present.
- [ ] Demo accounts deactivated or passwords changed.
- [ ] `uploads` and `pgdata` volumes on persistent storage; backups scheduled and a restore drill passed (docs/BACKUP_RESTORE.md).
- [ ] `/api/health` monitored externally.
- [ ] Production checks use a strong unique JWT secret (at least 32 random bytes); development secret values must not be reused.
- [ ] Production SMS delivery is tested with the configured provider and a test phone; development OTP mode is not production delivery.
- [ ] Configure JaaS or a secured self-hosted Jitsi domain for patient use; do not use public `meet.jit.si` with real patient data.
- [ ] Complete a real call with two separately authenticated participants on different networks before claiming telemedicine works.
- [ ] Legacy WebRTC signaling remains in-memory and single-instance; it is retained for compatibility and is not the active Jitsi media path.
