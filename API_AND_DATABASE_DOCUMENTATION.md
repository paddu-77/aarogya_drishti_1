# API and Database Notes

This is a navigation document for the existing API and PostgreSQL schema, not a replacement for them.

## API

- Express entry point: `backend/app.js`.
- Route modules: `backend/routes/`.
- Authentication and role checks: `backend/middleware/auth.js`.
- Detailed endpoint contracts: [docs/API.md](./docs/API.md).
- CORS is registered before route modules. `FRONTEND_URL` is a comma-separated exact-origin allowlist; local frontend origin is `http://localhost:3000`. Credentialed requests are enabled without a wildcard origin.
- `GET /api/health` reports database connectivity, whether every SQL migration is applied, configured/reachable AI status, SMS mode/configuration, and video signaling/ICE configuration.
- AI inference: authenticated `POST /api/screenings/:id/analyze`; source in `backend/controllers/screeningController.js`. Poor images are persisted `SKIPPED / IMAGE_INSUFFICIENT` without provider calls. Other images use configured `ORAL_API_URL`.
- Private image/report links use the signed-file endpoints described in `docs/API.md`; do not put login tokens in image URLs.

## PostgreSQL

- Connection and pool: `backend/config/db.js` (`pg`).
- Initial schema: `database/schema.sql`.
- Applied ordered migrations in the verified database:
  - `001_patient_auth.sql`
  - `002_hackathon_requirements.sql`
  - `003_widen_assessment.sql`
  - `004_coordination_and_registration.sql`
- Core tables include users, patients, consents, screenings, screening_habits, screening_symptoms, images, ai_analyses, clinical_reviews, referrals, appointments, investigations, consultations, navigation_tasks, and audit_events.
- Migration runner: `backend/utils/migrate.js`. Normal deployment startup applies pending migrations; it does not recreate the database.
- AI raw JSON is stored in `ai_analyses.raw_response`; normalized AI data and clinical reviews are stored separately.

## Current local integration

The verified local AIPipe endpoint is configured at `http://127.0.0.1:8010/api/analyze-oral-image`; it accepts multipart field `file` and uses its own Ollama Cloud credential. The loopback URL is appropriate only when the backend can reach AIPipe on that same machine/network namespace. Docker and remote deployments need a reachable service address.

No secrets or database credentials should be committed or copied into frontend configuration.
