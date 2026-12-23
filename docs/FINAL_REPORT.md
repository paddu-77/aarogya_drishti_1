# Aarogya Drishti – final requirement status (31 Oct 2026)

Gap analysis before changes: `docs/GAP_ANALYSIS.md`. Database backed up before migrations (`backups/aarogya_drishti-20261031-110519-pre-002.dump`).
Migrations added (additive only): `002_hackathon_requirements.sql`, `003_widen_assessment.sql`. No staff account, dashboard or patient record was deleted.

## Status by requirement

| # | Requirement | Status | Evidence / remaining gap |
|---|---|---|---|
| 1 | Offline-first PWA | **Partial** | Done and tested in browser (production build): installable manifest + service worker, app opens offline, encrypted (AES-GCM, non-extractable key) offline patient and screening drafts, sync queue with pending/synced/failed status, automatic sync on reconnect, retry with backoff, no duplicates (client UUIDs, tested on API and browser). **Not done:** test on a real Android phone (guide: `docs/ANDROID_TESTING.md`). Offline storage needs HTTPS or localhost. |
| 2 | Image quality | **Complete** | Guided views with framing/lighting guidance, preview/recapture, blur, dark/over-exposure, glare, orientation/aspect, size/format/dimension checks (device + server), SHA-256 checksum verified by server, body-site annotation with marker, private storage via 2-minute signed URLs, poor images recorded as "image insufficient" and never sent to AI. |
| 3 | AI transparency | **Complete (demo model)** | Provider, model version, provenance, timestamp, image quality, structured output, raw response, history, retries (tested with simulated outage), failure state, three outcome states. Localisation shown only if returned (demo stub returns none). Uses a clearly labelled **local demo stub** (`node demo-ai/server.js`) because no real AI API was supplied. |
| 4 | Consent | **Complete** | Four purposes, language, version, time, recorder; append-only history (DB trigger); checked before screening, photography and video. |
| 5 | Referral & appointment | **Complete** | Hospital confirmation, slots, booking, rescheduling, cancellation (reason), attendance, missed reason, reminders (en/te), overdue tracking, escalation, specialist assessment completion gate, bilingual printable slip. SMS reminders are recorded as FAILED until an SMS provider is configured. |
| 6 | Diagnostics & treatment | **Complete** | Six-stage forward-only investigation status, clinician-only review, five diagnosis categories (pathology categories need a received report), treatment linkage and post-treatment follow-up task; pathology separate from AI. |
| 7 | Patient navigation | **Complete** | Personal/unassigned queues, pending assessment/investigation, attempt history, transport, missed reasons, overdue, lost contact (3 unanswered), escalation, treatment initiation, bilingual non-sensitive reminders. |
| 8 | District analytics | **Complete** | Rates, MO review, suspicious findings, referrals, appointments, biopsies, pathology, treatment linkage, loss to follow-up, average time to review/diagnosis, village/PHC/mandal filters, Excel + PDF export (audited, rate-limited), small-number suppression, no identifiable data. |
| 9 | Security & privacy | **Partial** | Done: least-privilege scopes (Specialist assigned-care, PHC limits), ownership checks, record-access audit, append-only audit/consent/diagnosis tables, login + OTP rate limiting, TOTP MFA (optional enrolment), encrypted MFA secrets, signed short-lived file URLs (login token no longer in URLs), redacting JSON logs, security headers, export limits, backup/restore drill. **Not done:** HTTPS is configured (Caddy) but not deployed; no admin "reset MFA" flow; MFA is recommended, not enforced. |
| 10 | Deployment & monitoring | **Partial** | Dockerfiles built and both containers ran successfully; compose validated; health check; JSON logs with request IDs; error webhook hook; API docs; runbook; backup/restore scripts (restore drill passed: 24 tables, 160 rows). **Not done:** public deployed test URL; Caddy/nginx TLS not exercised; bash scripts not executed. |
| 11 | End-to-end scenario | **Complete (API) + browser checks** | `npm run test:e2e`: 20/20 steps. Browser: Telugu UI, offline registration + sync, video call connected (specialist UI + scripted patient peer in the same browser). Live camera capture on a phone not tested. |
| 12 | Test suite | **Complete** | Results below. |

## Test results (executed 31 Oct 2026 against local PostgreSQL 18)

| Suite | Command | Result |
|---|---|---|
| Clinical workflow smoke | `npm test` | 35 passed, 0 failed |
| Staff/patient auth + role matrix | `npm run test:auth` | 222 passed, 0 failed |
| Hackathon requirements (consent, duplicates, invalid/blurred/dark/glare images, checksum, AI failure + retry, DB failure, offline sync + duplicate retry, missed appointment, referral completion, video restrictions, MFA, rate limit, signed URLs, append-only audit, district privacy/export, secret leakage in API, bundle and logs) | `npm run test:requirements` | 117 passed, 0 failed |
| G. Madugula scenario | `npm run test:e2e` | 20/20 steps |
| Translations | `npm run check:i18n` (frontend) | passed – 829 keys, English and Telugu |
| Offline sync logic (agent test, kept outside repo) | `node sync.test.mjs` | 15/15 |
| Backup/restore drill | `ops/verify-restore.ps1` | PASS (24 tables, 160 rows) |
| Docker | `docker build` ×2 + container runs | both built; API healthy in container; web container serves SPA, `sw.js` no-cache, security headers |

Not executed: real Android device, real SMS/AI/video providers, public HTTPS deployment, bash ops scripts.

## External configuration still needed
- AI: `ORAL_API_URL`, `ORAL_API_KEY`, request format, and `ORAL_API_IS_DEMO=false` (currently the local demo stub).
- SMS: `SMS_PROVIDER` (msg91 or twilio) + credentials; then `PATIENT_OTP_DEV_MODE=false`.
- Video: JaaS or secured self-hosted Jitsi configuration; public `meet.jit.si` remains development-only.
- Production secrets: strong `JWT_SECRET`, `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY`, `FILE_URL_SECRET`; `DOMAIN`/`ACME_EMAIL` for Caddy; `FRONTEND_URL` for the deployed origin.

## Known limitations
- Legacy WebRTC signalling remains in memory (single API instance); Jitsi media is external and has not been validated with a two-participant call.
- Offline encryption key lives in the same browser profile.
- Demo database contains extra synthetic test records (deactivated where possible; audit history is append-only so they cannot be deleted).
