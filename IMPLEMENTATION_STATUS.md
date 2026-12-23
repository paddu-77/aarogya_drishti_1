# Implementation Status

Status snapshot: 2026-11-03. This audit is based on the source, local services, PostgreSQL, and tests available in this workspace. The official evaluation PDF named in the development prompt was not found in the workspace, so this is not a clause-by-clause PDF compliance claim.

## Audit

| Module | Existing implementation and evidence | Gap / action |
|---|---|---|
| React application | Vite/React 18 application with protected staff routes and a patient portal in `frontend/src/App.js`. | Screens were audited through routes and end-to-end tests, not manually browser-tested at every viewport. |
| Authentication | Express/JWT staff and patient authentication, role checks, revocation, MFA and test coverage. | SMS delivery is not configured; the local environment is in development OTP mode. |
| CORS | Express CORS middleware is before API routes, allows configured exact origins with credentials. Local preflight returned HTTP 204 and `Access-Control-Allow-Origin: http://localhost:3000`. | Hosted frontends must be listed in `FRONTEND_URL`; restart the backend after environment changes. |
| Patient registration and consent | PostgreSQL patient records, duplicate prevention, versioned consent and API tests. | External evaluation cases remain untested. |
| Image uploads and screening | Server checks MIME/signature, dimensions, aspect ratio and checksum; stores images and audit events. Device-provided flags mark poor images, which are skipped by the AI service. | Server does not independently compute blur/lighting quality or reliably verify that an image depicts an oral cavity before submitting it. |
| AI integration | FastAPI `aipipe` service forwards multipart image field `file` to Ollama Cloud. A local synthetic-image inference returned HTTP 200; raw provider response and normalized output were persisted in PostgreSQL. Poor-flagged images are stored `SKIPPED / IMAGE_INSUFFICIENT` with zero attempts. | This is a prompted general-purpose vision LLM, not an evidenced trained oral-disease classifier. No dataset, checkpoint, validation metrics, or independent test evidence was found. Do not use for clinical decisions. |
| Medical Officer and Specialist workflows | Case review, signed clinical decisions, referrals, consultations and role restrictions exist; the synthetic end-to-end scenario passed. | Clinical workflow coverage is software integration testing, not clinical validation. |
| Video | Authorized WebRTC signaling routes and consultation workflow exist. | No external STUN/TURN configuration was present; connectivity across real networks/NAT has not been established. |
| Appointments, diagnostics, referrals | Existing APIs, UI routes, PostgreSQL tables and coordination/requirements tests. | External hospital or diagnostic-provider connections are not established by this audit. |
| Patient Navigator | Assignment queues, contact attempts, follow-up, escalation and transport support exist and are covered by requirements tests. | Real outreach channels and field operations are not verified. |
| Patient portal | Profile, appointments, screening reports, referrals, diagnostics, follow-ups, notifications and help routes exist. Patient record ownership is enforced by backend authentication and scoped queries. | No independent security penetration test was performed. |
| District Admin | Dashboard and export endpoints use PostgreSQL queries; requirements tests exercise filters and exports. | No separate manual reconciliation of every aggregate against raw SQL was performed. |
| English/Telugu | Central translation modules and language preference exist. Translation check passed with all used keys covered. | Telugu clinical wording requires review by a qualified Telugu-speaking clinician. |
| Database and deployment | PostgreSQL connected; migrations `001`–`004` are applied. Docker Compose, Caddy and Nginx deployment configuration exist. | Public deployment URL and production infrastructure were not available for verification. |

## Highest-priority blockers

1. Obtain the official final-evaluation PDF and reconcile its exact mandatory clauses.
2. Obtain verifiable model/dataset/licence/training and independently evaluated performance evidence, or replace the prompted LLM with an appropriately validated model before representing results as oral-disease screening.
3. Implement and validate server-side visual quality/oral-image rejection rather than relying solely on client-supplied quality flags and a generative model prompt.
4. Configure and test production SMS and WebRTC ICE services if required for the evaluation.

See [AI_MODEL_VALIDATION_REPORT.md](./AI_MODEL_VALIDATION_REPORT.md), [FINAL_EVALUATION_CHECKLIST.md](./FINAL_EVALUATION_CHECKLIST.md), and [KNOWN_ISSUES.md](./KNOWN_ISSUES.md).
