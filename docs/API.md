# Aarogya Drishti API reference

Base URL: `http://<host>:5001/api` (behind the TLS proxy: `https://<domain>/api`). JSON in/out unless noted.
Authentication: `Authorization: Bearer <JWT>` (staff 8 h, patient 4 h). Tokens are re-checked against the database on every
request (deactivated account, changed role or logged-out token -> 401). Errors: `{ message, code? }`; 500 responses include `requestId`.
Roles: HW = Health Worker, MO = Medical Officer, SP = Specialist, NAV = Patient Navigator, ADMIN = District Admin, PATIENT.

## Health and auth
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /health | public | DB status, applied migrations, uptime, integration status (no secrets) |
| POST | /auth/login | public | `{email,password}` -> `{token,user}` or `{mfa_required,mfa_token}`; 5 failures/account or 30/IP per 15 min -> 429 `LOGIN_LOCKED` |
| POST | /auth/mfa/verify | public | `{mfa_token,code}` -> session |
| POST | /auth/mfa/setup, /auth/mfa/enable, /auth/mfa/disable | staff | TOTP enrolment (`{code}` for enable/disable) |
| GET | /auth/me | any | current user (+ `mfa_enabled`, `mfa_recommended`) |
| POST | /auth/logout | any | revokes the token server-side |
| GET | /patient-auth/config | public | whether OTP login is available |
| POST | /patient-auth/send-otp | public | `{mobile}`; cooldown 60 s, 5/hour/mobile, 30/hour/IP; dev mode returns a labelled test OTP |
| POST | /patient-auth/verify-otp | public | `{mobile,otp}` -> session, or profile list for shared phones |
| POST | /patient-auth/select-profile | public | `{selection_token,patient_id}` |

## Files (private images and reports)
| GET | /files/sign?resource=image:&lt;id&gt;\|report:&lt;id&gt; | clinical staff with access, or the patient | returns a URL valid `FILE_URL_TTL_SECONDS` (120 s), bound to the user |
|---|---|---|---|
| GET | /files/serve/:resource?u&exp&sig | signed | streams the file (no login token in URLs); access is re-checked and audited. Images return `Cross-Origin-Resource-Policy: cross-origin` for embedding from a separate origin; reports retain `same-site`. |

## Patients and consent
| GET | /patients?search&village&active=all | HW (own PHC), MO, SP (referred to them), NAV (own PHC / tasks) | |
|---|---|---|---|
| POST | /patients | HW, MO | optional `client_uuid` -> idempotent offline sync (200 + `sync_replayed`) ; 409 `DUPLICATE_PATIENT` |
| GET/PUT/DELETE | /patients/:id | read: clinical; write: HW, MO | DELETE deactivates (records are never deleted); reads are audited (`VIEW`) |
| GET | /patients/:id/history | clinical | longitudinal timeline with `type`, `detail`, `params` |
| POST | /patients/:id/consents | HW, MO, SP | `{purposes:[CLINICAL_EXAMINATION,ORAL_PHOTOGRAPHY,TELEMEDICINE,DATA_PROCESSING], consent_given, language, version, witness_name}`; append-only |
| GET | /patients/:id/consents | clinical | history + current status per purpose |

## Screening, images, AI
| POST | /screenings | HW, MO | `{patient_id, client_uuid?}`; needs CLINICAL_EXAMINATION + DATA_PROCESSING consent (400 `CONSENT_MISSING`) |
|---|---|---|---|
| GET | /screenings, /screenings/:id | clinical (scoped) | case detail includes images, AI history, reviews |
| PUT | /screenings/:id/habits, /symptoms | HW, MO | replaces the set (idempotent) |
| POST | /screenings/:id/images | HW, MO | multipart: `image`, `oral_view`, `body_site`, `annotation` JSON, `quality_status`, `quality_flags` JSON, `quality_metrics`, `sha256`, `client_uuid`. Server checks file signature, dimensions (shorter side ≥ 480 px), aspect ratio, EXIF orientation, checksum; needs ORAL_PHOTOGRAPHY consent |
| POST | /screenings/:id/analyze | HW, MO | poor images -> `SKIPPED/IMAGE_INSUFFICIENT` (not sent); others -> AI API with retries; stores provider, model version, provenance, outcome, structured output, raw response |
| POST | /screenings/:id/submit | HW, MO | repeat-safe |
| POST | /screenings/:id/review | MO | signed review (independent of AI) |
| GET | /screenings/ai/status, /screenings/ai/analyses | clinical | |
| GET/DELETE | /images/:id/file, /images/:id | clinical / HW, MO | header auth only; images with AI records cannot be deleted |

AI outcomes: `IMAGE_INSUFFICIENT`, `SUSPICIOUS_FOR_REVIEW`, `NO_SUSPICIOUS_FINDING`, `INDETERMINATE`, `FAILED`. Localisation is stored only if the model returns boxes/heatmap.

`GET /health` reports database connectivity and whether all migrations are applied separately from integration status. `db_latency_ms` measures the PostgreSQL migration-status query only; it does not include the AI probe. The AI integration includes `configured`, `reachable`, and a sanitized HTTP/network status; reachability is checked with a lightweight `HEAD` request (it does not submit an image). SMS reports development mode, unavailable, or configured-but-not-verified (health does not send an OTP). Video reports signaling and external ICE configuration separately.

## Referrals, appointments, reminders, video
| GET | /referrals?status&priority&overdue=1&escalated=1 | clinical (SP: assigned only) | `is_overdue`, `due_by` (URGENT 3 d, HIGH 7, MEDIUM 14, LOW 30) |
|---|---|---|---|
| POST | /referrals | MO | |
| PUT | /referrals/:id | MO, SP, NAV | `COMPLETED` refused until assessment (400 `ASSESSMENT_REQUIRED`); `CLOSED` MO only |
| POST | /referrals/:id/confirm-hospital | MO, SP, NAV | `{hospital_reference}` -> ACCEPTED |
| POST | /referrals/:id/complete-assessment | SP, MO | `{specialist_assessment, recommendation}` -> COMPLETED |
| POST | /referrals/:id/escalate | NAV, MO | `{note}` |
| GET | /appointments, /appointments/slots?hospital&date | clinical | |
| POST/PUT | /appointments, /appointments/:id | clinical | reschedule `{appointment_date, appointment_time}`; `{status:MISSED, missed_reason}` (reason required, creates navigator task); `{status:CANCELLED, cancel_reason}`; `{status:COMPLETED}` = attended |
| GET | /reminders/preview?appointment_id\|patient_id&language | NAV, MO, HW | non-sensitive en/te text |
| POST | /reminders | NAV, MO, HW | `{appointment_id|patient_id, channel: SMS|PHONE_CALL|IN_PERSON, language}`; SMS without provider is stored as FAILED with the reason |
| POST | /video/:appointmentId/session | assigned SP / MO with access / the patient | confirmed VIDEO appointment + TELEMEDICINE consent; creates/reuses an unpredictable room; returns a short-lived participant token, Jitsi domain/room and (JaaS only) short-lived Jitsi JWT |
| GET | /video/:appointmentId/access | participants | Legacy alias for session creation |
| GET/POST | /video/:appointmentId/signal | participants | Participant-presence and legacy WebRTC signalling; requires the short-lived video token |
| POST | /video/:appointmentId/session/end | assigned clinician | Ends the active session; patient participants cannot terminate the clinician's session |
| GET | /consultations/video-config | clinical staff | Jitsi provider/domain and public-instance warning metadata; never returns signing keys |
| GET/POST | /consultations | clinical / SP, MO | Stores notes, recommendation and outcome; a non-demo VIDEO consultation requires both authorized participants to have joined |
| PUT | /consultations/:id | SP, MO | Updating clinical content revokes any previous patient release |

## Diagnostics, outcomes, navigation
| GET/POST/PUT | /investigations, /investigations/:id | clinical / SP, MO / SP, MO, NAV | status forward-only; CLINICIAN_REVIEWED and doctor review by SP/MO only; report must be PDF/JPG/PNG |
|---|---|---|---|
| GET | /outcomes?patient_id | clinical | diagnoses + treatments |
| POST | /outcomes/diagnoses | SP, MO | categories SCREEN_POSITIVE, CLINICAL_SUSPICION, CLINICIAN_ASSESSED_PRECANCER, PATHOLOGY_CONFIRMED_MALIGNANCY, NO_MALIGNANCY_ON_PATHOLOGY (pathology categories need a received report); append-only, simulated |
| POST/PUT | /outcomes/treatments, /outcomes/treatments/:id | SP, MO, NAV | treatment linkage; `next_followup_date` creates a navigator reminder task |
| GET | /navigation?queue=mine\|unassigned\|overdue\|escalated\|lost | NAV, MO | |
| GET | /navigation/queues | NAV, MO | pending assessment / investigation, overdue referrals, missed appointments, lost contact, treatment not started |
| POST | /navigation/:id/claim, /attempts, /escalate | NAV (claim), NAV/MO | attempts `{channel, outcome, notes}`; 3 consecutive unanswered -> LOST_CONTACT |

## Patient portal (role PATIENT; patient id always taken from the token)
`/patient-portal/me`, `/summary`, `/appointments` (GET/POST, `/:id/cancel`), `/booking-options`, `/slots`, `/screenings`, `/screenings/:id`,
`/referrals`, `/investigations`, `/follow-ups`, `/notifications`, `/me/language`.

## Dashboards and admin
| GET | /dashboard/summary | staff | |
|---|---|---|---|
| GET | /dashboard/district?village&phc&mandal | ADMIN, MO | aggregate only; breakdown cells below `SMALL_CELL_THRESHOLD` shown as `<5` |
| GET | /dashboard/district/export?format=xlsx\|pdf | ADMIN | aggregate only, audited, `EXPORT_LIMIT_PER_HOUR` |
| GET | /dashboard/audit?action&actor&from&to | ADMIN | append-only audit trail (who, what, when, which record, from/to status) |
| GET/POST/PATCH | /users, /users/:id/active, /users/:id/role | ADMIN | |
