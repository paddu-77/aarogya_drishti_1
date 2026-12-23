# Aarogya Drishti

Oral cancer screening, referral and follow-up platform for primary health centres (PHCs).

Synthetic data only. AI output is advisory, for research demonstration only. NOT FOR CLINICAL USE.

Node/Express + PostgreSQL backend, React (Vite) PWA frontend, English / తెలుగు interface.

**Project handover:** see [docs/FINAL_PROJECT_HANDOVER.md](docs/FINAL_PROJECT_HANDOVER.md) for architecture, role matrix,
user guides, deployment/backup references, QA evidence, known limitations and the presentation.

---

## 1. Login credentials (demo)

### Healthcare staff – http://localhost:3000/login

All demo staff accounts use the password **`Demo@123`**. They are not shown on the login screen.

| Role | Email | Password | Name in demo data | PHC |
|---|---|---|---|---|
| Health Worker (ASHA) | `worker@aarogya.demo` | `Demo@123` | Lakshmi Devi (ASHA) | PHC Kondapur |
| Medical Officer | `officer@aarogya.demo` | `Demo@123` | Dr. Ravi Kumar | PHC Kondapur |
| Specialist | `specialist@aarogya.demo` | `Demo@123` | Dr. Anitha Rao | District Hospital |
| Patient Navigator | `navigator@aarogya.demo` | `Demo@123` | Suresh Babu | PHC Kondapur |
| District Admin | `admin@aarogya.demo` | `Demo@123` | District Admin | – (all PHCs) |

- After 5 wrong passwords an account is locked for 15 minutes (`LOGIN_MAX_FAILS_PER_ACCOUNT`, `LOGIN_WINDOW_MINUTES`).
- If MFA has been switched on for an account (Security page), login also asks for the 6-digit authenticator code.

### Patients – http://localhost:3000/patient/login

Patients log in with **mobile number + OTP** (no password).

| Patient | Mobile | Patient code |
|---|---|---|
| Test Patient One | `9000000001` | AD-2026-00001 |
| Test Patient Two | `9000000002` | AD-2026-00002 |
| Test Patient Three (has referral, appointment, biopsy) | `9000000003` | AD-2026-00003 |
| Test Patient Four | `9000000004` | AD-2026-00004 |

- In local development (`PATIENT_OTP_DEV_MODE=true` in `backend/.env`) no SMS is sent; the OTP is shown on screen, clearly labelled as a test OTP.
- Any active patient registered by a health worker can log in the same way with their mobile number.
- Limits: OTP valid 5 minutes, 60 s before resend, 5 OTPs per mobile per hour, 5 wrong attempts per OTP.
- If several family members share one mobile number, the patient chooses a profile after verifying the OTP.

---

## 2. How to run (Windows, local)

### Requirements
- Node.js 24 (`node -v`)
- PostgreSQL (developed on PostgreSQL 18, service `postgresql-x64-18`)

### First-time setup (only once)

```powershell
# 1. Create the database (PostgreSQL bin folder: C:\Program Files\PostgreSQL\18\bin)
createdb -U postgres aarogya_drishti

# 2. Backend
cd aarogya-drishti\backend
copy .env.example .env        # then edit .env: DATABASE_URL, JWT_SECRET, etc. (see section 5)
npm install
npm run setup-db              # DESTRUCTIVE: drops all tables, loads demo data + demo accounts, applies migrations

# 3. Oral image AI provider
cd ..\aipipe\aipipe
copy .env.example .env        # set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AUTH_TOKEN in aipipe\aipipe\.env

# 4. Frontend
cd ..\..\frontend
copy .env.example .env        # VITE_API_URL=http://localhost:5001/api
npm install
```

For an existing database with data you want to keep, use `npm run migrate` instead of `npm run setup-db`
(it only applies new files from `database/migrations/`).

### Every time – start three terminals

| Terminal | Command | URL |
|---|---|---|
| 1. Oral image AI API (needed for AI results) | `cd aarogya-drishti\aipipe\aipipe` then `pip install -r requirements.txt` (first time) and `python main.py` | http://localhost:8000/health |
| 2. Backend API | `cd aarogya-drishti\backend` then `npm start` (or `npm run dev` for auto-reload) | http://localhost:5001/api/health |
| 3. Frontend | `cd aarogya-drishti\frontend` then `npm start` | http://localhost:3000 |

Open http://localhost:3000/login (staff) or http://localhost:3000/patient/login (patients).

Health check: http://localhost:5001/api/health reports database, migrations, and integration status; an unavailable configured AI endpoint makes overall status `"degraded"`.

### Common problems
- `database: disconnected` / backend fails to start: check the PostgreSQL service is running and `DATABASE_URL` is correct
  (URL-encode `@` in the password as `%40`).
- CORS error in the browser: the frontend origin must be listed in `FRONTEND_URL` (e.g. `http://localhost:3000,http://localhost:4173`).
- AI analysis shows FAILED: the oral image AI API (terminal 1) is not running, Cloudflare credentials in `aipipe\aipipe\.env` are invalid, or `ORAL_API_URL` in `backend\.env` does not match its port.
- Patient login says "SMS not configured": set `PATIENT_OTP_DEV_MODE=true` for local testing, or configure an SMS provider.

### Docker (production stack)
`docker compose build && docker compose up -d` – Postgres, API, nginx frontend and Caddy (HTTPS). Full steps: `docs/DEPLOYMENT.md`.

---

## 3. What has been implemented

### Staff web app (by role)

| Role | Pages / what they can do |
|---|---|
| Health Worker | Dashboard, register patients, new screening (consent, habits, symptoms, guided oral photos), AI results, referrals, appointments, Sync Center (offline drafts) |
| Medical Officer | Everything the health worker does + Reviews queue (agree/disagree with AI, recapture, defer, clinical impression, signed review), create referrals, telemedicine, diagnostics, navigation |
| Specialist | Patients and referrals assigned to them, accept referrals, appointments, video consultations, specialist assessment, investigations (biopsy), diagnosis and treatment |
| Patient Navigator | Navigation queue (personal/unassigned), contact attempts (phone/home visit/SMS), transport, reminders, missed appointments, lost contact, escalation |
| District Admin | District analytics dashboard (filters by village/PHC/mandal, Excel + PDF export), user management, audit logs |
| All staff | Security page (change password, optional TOTP MFA), English/Telugu language switch |

### Patient portal
Home, my profile, my appointments, book an appointment, screening history and reports (AI results visible only after a
Medical Officer review), referrals, diagnostics, follow-ups, notifications, help.

### Features by area
1. **Offline-first PWA** – installable app, service worker, encrypted offline drafts (AES-GCM) for patients and screenings,
   sync queue (pending/synced/failed), auto-sync on reconnect with retry, no duplicate records.
2. **Image quality** – guided views (tongue, inner cheek, gums, palate, floor of mouth), preview/recapture, blur, dark/bright,
   glare, orientation and size checks on device and server, SHA-256 checksum, body-site marker; poor images are never sent to AI.
3. **AI analysis** – sends images to the configured oral disease API, stores provider, model version, raw response,
   retries and history; outcomes: suspicious / no suspicious finding / indeterminate / image insufficient / failed.
   Images go to `aipipe` (FastAPI, Llama 3.2 11B vision via Cloudflare Workers AI) which returns NORMAL / ABNORMAL / UNCERTAIN with
   confidence, observations and a recommendation. Outputs are advisory only, are not clinically validated, and do not
   confirm or rule out cancer. When `ORAL_API_IS_DEMO=true` or the provider marks a response as a demo, the result is
   labelled `DEMO AI – NOT FOR CLINICAL USE`. The older offline stub (`npm run demo-ai`, port 5055) remains for local testing.
4. **Consent** – four purposes (clinical exam, photography, telemedicine, data processing), language, version, time,
   recorder; append-only history; checked before screening, photography and video.
5. **Referral & appointments** – referral to hospital/specialist with priority, slots, booking, reschedule, cancel (with reason),
   attendance, missed reason, reminders (English/Telugu), overdue tracking, escalation, printable bilingual referral slip.
6. **Diagnostics & treatment** – six-stage investigation status (advised → clinician reviewed), five diagnosis categories,
   treatment linkage and post-treatment follow-up.
7. **Patient navigation** – task queues, contact attempt history, transport, lost contact after 3 failed attempts, escalation.
8. **Telemedicine** – appointment-authorized Jitsi consultations embedded with `@jitsi/react-sdk`; the backend creates an unpredictable room, checks patient/clinician identity and consent, and issues JaaS JWTs only when configured. Public meet.jit.si is development-only, not production-grade private. Consultation notes are saved only after both authorized participants join.
9. **District analytics** – screening, review, referral, appointment, biopsy, pathology, treatment and loss-to-follow-up
   rates, average times; small numbers suppressed; no identifiable data; exports audited and rate-limited.
10. **Security & privacy** – JWT re-checked against the database on every request (logout/deactivation take effect
    immediately), role checks on every API route, PHC and assigned-care data scopes, audit log, login and OTP rate limiting,
    TOTP MFA with encrypted secrets, short-lived signed file URLs, redacted JSON logs, security headers.
11. **Deployment & operations** – Dockerfiles, docker-compose with Caddy HTTPS, health check, request IDs, error webhook,
    backup/restore scripts (`ops/`), runbook.
12. **Languages** – all interface text in `frontend/src/translations/en.js` and `te.js`; `npm run check:i18n` verifies both.

Detailed status and test evidence: `docs/FINAL_REPORT.md`.

---

## 4. Tests

Start the backend (and the demo AI stub for the last two) first.

| Command (in `backend/`) | What it checks | Last result |
|---|---|---|
| `npm test` | End-to-end clinical workflow smoke test | 35 passed |
| `npm run test:auth` | Staff/patient logins, role matrix, OTP rules, data ownership (needs `PATIENT_OTP_DEV_MODE=true`) | 222 passed |
| `npm run test:requirements` | Consent, image checks, AI failure/retry, offline sync, MFA, rate limits, audit, exports | 117 passed |
| `npm run test:e2e` | Full patient journey scenario | 20/20 steps |
| `npm run check:i18n` (in `frontend/`) | English + Telugu text for every key | passed |

---

## 5. Configuration (backend `.env`)

See `backend/.env.example` for the full list.

| Setting | Purpose |
|---|---|
| `DATABASE_URL`, `PORT` (5001), `JWT_SECRET`, `FRONTEND_URL` | Basic API setup |
| `ORAL_API_URL`, `ORAL_API_KEY`, `ORAL_API_MODE` (multipart/base64), `ORAL_API_IMAGE_FIELD`, `ORAL_API_KEY_HEADER`, `ORAL_API_KEY_PREFIX` | AI API. For the local aipipe service in this setup: `ORAL_API_URL=http://localhost:8000/api/analyze-oral-image`, no backend key. The aipipe service uses Cloudflare credentials from `aipipe\aipipe\.env`. For the offline stub: `ORAL_API_URL=http://localhost:5055/analyze`, key = `DEMO_AI_KEY` |
| `SMS_PROVIDER` = `msg91` (`MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_OTP_VAR`) or `twilio` (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`) | Patient OTP and reminder SMS |
| `PATIENT_OTP_DEV_MODE` | `true` = show test OTP on screen (development only, ignored when `NODE_ENV=production`) |
| `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY`, `FILE_URL_SECRET` | Secrets for OTP hashes, MFA encryption, signed file URLs |
| `JITSI_DOMAIN` | Jitsi hostname (development default: `meet.jit.si`; use a secured self-hosted domain for production) |
| `JITSI_JAAS_APP_ID`, `JITSI_JAAS_KEY_ID`, `JITSI_JAAS_PRIVATE_KEY` | Optional JaaS signing configuration. Keep the private key in backend secrets only; newline escapes (`\n`) are supported. Set all three and use `JITSI_DOMAIN=8x8.vc`. |
| `VIDEO_STUN_URLS`, `VIDEO_TURN_URLS`, `VIDEO_TURN_SHARED_SECRET` | Legacy WebRTC signaling compatibility only; current telemedicine media uses Jitsi. |

OTPs are stored only as HMAC-SHA256 hashes. Patient tokens have role `PATIENT`, which no staff route accepts; patient portal
endpoints take the patient id only from the token, so patients see only their own records.

---

## 6. Project structure

```
aarogya-drishti/
├── backend/            Express API (controllers, routes, middleware, services, utils/tests), demo-ai stub, uploads/
├── frontend/           React + Vite PWA (pages, patient portal, components, services, translations)
├── database/           schema.sql, seed.sql (demo data), migrations/
├── docs/               API.md, DEPLOYMENT.md, RUNBOOK.md, BACKUP_RESTORE.md, ANDROID_TESTING.md, FINAL_REPORT.md, GAP_ANALYSIS.md
├── deploy/             Caddyfile, nginx configs, compose.env.example
├── ops/                Database backup / restore scripts (PowerShell + bash)
└── docker-compose.yml, Dockerfile.backend, Dockerfile.frontend
```

---

## 7. Still pending

- A clinically validated oral cancer model – currently aipipe uses a general-purpose vision model (Llama 3.2 11B via Cloudflare Workers AI).
- SMS provider credentials – needed for patient OTP and SMS reminders outside development mode.
- Production JaaS or secured self-hosted Jitsi configuration and a successful two-authorized-participant test call. Public `meet.jit.si` is development-only.
- Public HTTPS deployment (Caddy is configured but not deployed); testing on a real Android phone.
- MFA is optional (recommended for admin, medical officer, specialist); no admin "reset MFA" flow yet.
- Before real use: change or deactivate the demo accounts (`Demo@123`).
#   a a r o g y a _ d r i s h t i _ 1  
 