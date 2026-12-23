# Aarogya Drishti — Architecture

## System context

```text
Browser (React/Vite PWA)
  ├─ HTTPS same-origin /api ── Caddy ── Node.js/Express API ── PostgreSQL
  │                                  └─ private uploads volume (images/reports)
  ├─ static frontend ───────── Nginx
  └─ encrypted local drafts / offline queue ─ IndexedDB

Express API ── configured oral-image API (FastAPI integration)
            ├─ optional SMS provider (MSG91/Twilio)
            └─ appointment-authorized Jitsi meetings (meet.jit.si, JaaS or self-hosted)
```

In the Compose deployment, PostgreSQL and the API are on a private Docker network; Caddy is the public TLS/reverse-proxy entry point. Production `/api` is intended to share the frontend origin. The local developer server can proxy `/api` to a separate backend origin.

## Components

### Frontend

- React 18, JavaScript/JSX, Vite and separate CSS stylesheets.
- React Router page navigation; route pages and chart code are lazy loaded.
- Central English/Telugu translation modules in `frontend/src/translations/`.
- PWA shell/service worker and encrypted IndexedDB-backed offline drafts and sync queue.
- Authenticated API calls and private signed image/report URLs.

### Backend

- Node.js 24 and Express API in `backend/`.
- JWT sessions, database-backed token/account validation, role authorization, patient OTP and staff TOTP MFA.
- PostgreSQL pool and additive SQL migrations in `database/migrations/`.
- Clinical controllers/routes, signed file service, audit events, image quality validation and optional external integrations.
- Jitsi meeting rooms are appointment-bound; room names are random and stored on `video_sessions`. JaaS JWTs are signed by the backend only.
- JSON request/error logging; slow-query logs record a statement fingerprint and duration only.

### AI and external services

- The API preserves provider response data internally, exposes guarded structured output, and treats AI as advisory rather than diagnostic.
- The AI integration is configured to call the existing FastAPI oral-image service. Health `HEAD` reachability is not a clinical validation.
- Telemedicine embeds Jitsi through `@jitsi/react-sdk`; public `meet.jit.si` is development-only and does not provide production-grade patient privacy. Recording, livestreaming and transcription are disabled in app configuration.
- SMS is optional and currently in development mode in the checked local environment.
- Video appointments require an authorized patient or assigned specialist/Medical Officer and TELEMEDICINE consent. Participant presence is recorded; legacy WebRTC signalling remains for API compatibility. Public Jitsi rooms are not suitable for real patient data.

## Folder map

```text
frontend/src/
  App.js                 routes and lazy loading
  components/            shared UI components
  pages/                 staff and patient pages
  services/              API, offline storage and sync
  styles/                separate CSS
  translations/          English and Telugu dictionaries
backend/
  app.js                 Express entry point, health, CORS and middleware
  config/                PostgreSQL configuration
  controllers/            API handlers
  middleware/             auth, authorization, error handling
  routes/                 Express route registration
  services/               AI, SMS, video and file services
  utils/                  access, audit, validation and test utilities
database/
  schema.sql              base schema for a fresh database only
  migrations/             additive upgrades for an existing database
deploy/                   Caddy and Nginx configuration
ops/                      backup, restore and operational scripts
docs/                     project, phase, workflow and operations documents
aipipe/                   FastAPI oral-image integration service
```

`database/schema.sql` contains destructive table-reset statements for fresh database setup; do not run it against an existing database. For existing data use the additive migration workflow documented in [DEPLOYMENT.md](./DEPLOYMENT.md).
