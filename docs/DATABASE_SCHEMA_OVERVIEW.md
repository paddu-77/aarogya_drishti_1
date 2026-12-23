# PostgreSQL Schema Overview

This is a relationship-oriented guide, not a substitute for the authoritative SQL in `database/schema.sql` and `database/migrations/`.

## Clinical and workflow entities

| Entity | Purpose and key relationships |
|---|---|
| `users` | Healthcare staff/admin accounts, roles, PHC assignment and MFA state |
| `patients` | Patient identity, demographic and PHC/village fields; staff creator reference |
| `patient_accounts` | Patient portal account linked one-to-one to a patient |
| `consents` | Append-only patient consent records and recording staff |
| `screenings` | Patient screening episode and assigned Health Worker |
| `screening_habits`, `screening_symptoms` | Structured exposure and symptom entries linked to a screening |
| `images` | Private uploaded image metadata, patient/screening linkage, quality and replacement linkage |
| `ai_analyses` | Provider analysis history; raw provider payload is protected and not included in ordinary API views |
| `clinical_reviews` | Separate Medical Officer decision/signature and observations |
| `referrals` | Patient/screening referral, assigned Specialist, priority, status and follow-up timing |
| `appointments` | Patient/referral/Specialist appointment, status, attendance and consultation mode |
| `consultations` | Appointment-linked clinician consultation record |
| `investigations` | Diagnostics/biopsy state, report reference and clinician review |
| `diagnoses`, `treatments` | Append-only diagnosis history and linked care/treatment follow-up |
| `navigation_tasks`, `contact_attempts`, `reminders` | Patient follow-up queues and communication history |
| `image_replacement_requests`, `image_replacement_events` | Specialist request, patient replacement, status history and acceptance |
| `video_sessions`, `video_session_participants` | Appointment-linked session lifetime and participant sides |
| `user_mfa_recovery_codes` | Hashed one-time staff MFA recovery codes |
| `patient_otp_requests`, `revoked_tokens`, `login_attempts` | Hashed/expiring OTP request records, token revocation and rate-limit history |
| `audit_events` | Append-only actor/action/resource audit history |

Most clinical records reference `patients`; screenings connect images, AI analyses and reviews; referrals connect screenings to specialists and appointments; appointments connect consultation/video records; navigation and reminder records support follow-up. Foreign keys and indexes are defined in the base schema and additive migrations.

## Migration inventory verified in the local health response

`001_patient_auth.sql`, `002_hackathon_requirements.sql`, `003_widen_assessment.sql`, `004_coordination_and_registration.sql`, `005_offline_consent_idempotency.sql`, `006_patient_release_controls.sql`, `007_phase5_clinical_release.sql`, `008_phase5b_image_replacements.sql`, `009_phase6_mfa_video_sessions.sql`, and `010_phase6_mfa_enrollment_expiry.sql`.

The local API reported 10/10 applied. This does not certify any other environment. Never drop or truncate production tables to apply an update.

