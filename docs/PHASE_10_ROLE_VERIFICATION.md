# Phase 10 — Role Verification Matrix

| Role | API authorization / regression evidence | Browser workflow evidence | Status |
|---|---|---|---|
| Health Worker | Login, own-scope patient access, screening/image paths and role restrictions covered by auth/requirements/e2e suites | Signed in; dashboard loaded; responsive views checked | API and dashboard smoke verified |
| Medical Officer | Login, review/referral permissions, patient data and clinical workflows covered by auth/requirements/e2e suites | Not separately walked in the browser | API verified; full UI manual check pending |
| Specialist | Assigned referral/patient restrictions, assessment/diagnostics and consultation routes covered by suites | Not separately walked in the browser | API verified; full UI manual check pending |
| Patient Navigator | Login, navigation/task and appointment workflows covered by auth/coordination/e2e suites | Not separately walked in the browser | API verified; full UI manual check pending |
| District Admin | Aggregate dashboard, audit/user management and patient-identification restrictions covered by auth suite | Not separately walked in the browser | API verified; full UI manual check pending |
| Patient | OTP/session, ownership, portal-only access and release restrictions covered by auth/requirements suites | Development OTP login reached patient portal | API and portal sign-in verified; full patient workflow pending |

All automated test data was synthetic. Browser-only live video, camera/microphone and offline-PWA checks were not performed. This table distinguishes API evidence from manual UI evidence; it does not claim complete end-to-end role certification.

