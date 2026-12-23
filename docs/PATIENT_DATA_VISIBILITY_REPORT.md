# Patient Data Visibility Report

**Date:** 2026-11-03  
**Scope:** Phase 2 role-based patient visibility and dashboard refresh.

## Root cause

The backend already read patient data from one PostgreSQL database. The visibility inconsistency came from a mismatch between patient registration and access scope: the browser could submit any PHC, while Health Worker patient lists and dashboard queries filter patients to the authenticated worker’s PHC. The authenticated PHC was embedded in a JWT and could also become stale if the user’s PHC assignment changed.

The access helper failed open for a Health Worker with no PHC by omitting the filter. It also allowed a Navigator without a PHC to see the unassigned-task claim queue across PHCs. These cases are now fail-closed or limited to directly assigned care.

## Current supported visibility

| Role | Patient visibility |
|---|---|
| Health Worker | Patient records in the worker’s current assigned PHC. Registration and edits must remain in that PHC. |
| Medical Officer | Patient records across PHCs for clinical review. A new patient without a screening is not a pending-review case. |
| Specialist | Patients assigned through specialist referrals or appointments; unrelated patients remain hidden. |
| Patient Navigator | Patients with tasks/referrals assigned to that Navigator, plus open unassigned claim-queue tasks only within the Navigator’s assigned PHC. |
| District Admin | De-identified district-level counts, filters, and aggregates. The staff patient-detail API remains forbidden. |
| Patient | Only the patient identity bound to the verified patient-auth token through patient-portal routes. |

These are intentional workflow and privacy limits, not missing synchronization between separate databases.

## Dashboard/list refresh

`PatientsPage` fetches `/api/patients` from the backend and reloads after an online registration response. `DashboardPage` fetches `/api/dashboard/summary` on mount; district analytics use `/api/dashboard/district`. No dashboard is populated solely from React state. Tests confirmed that a newly persisted patient appears in the authorized Health Worker and Medical Officer lists and in their scoped PostgreSQL-backed counts. A fresh Medical Officer login also retrieved the record.

Specialist and Navigator lists correctly omit the unassigned registration until a referral, appointment, or follow-up assignment exists. District Admin statistics count active registrations without returning identifiable patient details. Patient ownership remains enforced by the patient-auth system and patient-portal APIs.

## Changes made

- [`backend/utils/access.js`](../backend/utils/access.js) — Health Worker with no PHC receives an impossible scope; Navigator unassigned-task scope is PHC-bound and is disabled without a PHC.
- [`backend/middleware/auth.js`](../backend/middleware/auth.js) — refreshes the staff PHC from the current PostgreSQL user row for each authenticated request.
- [`backend/controllers/patientController.js`](../backend/controllers/patientController.js) — rejects Health Worker PHC mismatch and missing PHC on registration/update.
- [`frontend/src/components/PatientForm.js`](../frontend/src/components/PatientForm.js) — shows the Health Worker’s assigned PHC as read-only.
- [`backend/utils/coordinationTest.js`](../backend/utils/coordinationTest.js) — verifies role visibility, no-PHC fail-closed behavior, fresh login visibility, and database-derived dashboard counts.

No role permissions were broadened, and no existing patient data was changed for repair.

## Tests

- `npm run test:coordination` — **85 passed, 0 failed**, including Health Worker, Medical Officer, Specialist, Navigator, District Admin, and patient portal access assertions.
- `npm run test:auth` — **222 passed, 0 failed**, including authenticated patient API restrictions and patient ownership checks.
- `npm run test:e2e` — **20/20 steps passed**, including registration, consent, screening, referral, Navigator assignment, District statistics, patient-result release, and API role restrictions.

## Remaining limits

- Legacy records whose stored PHC differs from the intended PHC may remain hidden from the original Health Worker. They require authorized review; no bulk reassignment was attempted.
- Offline entries are not centrally visible until existing sync succeeds. Offline synchronization is Phase 3 and was not changed here.
- District Admin can see permitted aggregates but cannot retrieve identifiable patient records.
