# Patient Registration Fix Report

**Date:** 2026-11-03  
**Scope:** Phase 2 only — patient registration and central PostgreSQL persistence.

## Summary

Patient registration already used the shared PostgreSQL `patients` table and returned the inserted row. The inconsistency was caused by trusting the submitted PHC even though Health Worker reads are scoped to the PHC on the authenticated account. A Health Worker could therefore save a patient under a different PHC and then be unable to find the patient in their own list. The PHC assignment was also not required when the account had no PHC.

The patient API now derives the Health Worker PHC from the current `users` row, rejects a conflicting submitted PHC, and fails closed for users without an assigned PHC. Registration fields are normalized and validated against the existing schema before insertion. Patient date-of-birth values are returned as `YYYY-MM-DD` rather than timezone-shifted timestamps.

## Registration flow inspected

`PatientForm` sends the form through Axios to `POST /api/patients`. Express applies JWT authentication before the patient routes; those routes restrict create/update to Health Workers and Medical Officers. `patientController` validates the request, checks existing idempotency and duplicate rules, assigns a patient code, inserts into PostgreSQL, records the existing audit event, and returns the persisted row. After the response succeeds, the form calls its saved callback and `PatientsPage` reloads the patient list from `/api/patients`.

Online success is therefore shown only after a successful API response. The existing offline path continues to say that the record is saved locally and pending sync; it is not represented as a completed central registration.

## Data fields and existing workflow

The existing patient columns are retained: name, age, date of birth, gender, mobile, village, habitation, gram panchayat, mandal, PHC, medical history, previous screening history, previous referral history, creator, and registration timestamps. Patient code assignment, `client_uuid` idempotency, and the unique identity index remain in place.

The form/API validates required identity and contact fields, gender values, mobile format, whole-number age bounds, date-of-birth format/future dates, and existing `VARCHAR` limits. Demographic and history fields are persisted in the existing `patients` table.

Consent is recorded separately through `POST /api/patients/:id/consents`, before screening. All selected purpose rows now save in one PostgreSQL transaction. Tobacco/areca exposure and symptoms belong to the existing screening-habit and screening-symptom records, not the patient registration row; those are captured in the screening workflow. These fields are not discarded by patient registration because they are not submitted as registration fields.

## Files changed

- [`backend/controllers/patientController.js`](../backend/controllers/patientController.js) — validation, Health Worker PHC enforcement, date-only serialization, and transactional consent writes.
- [`backend/middleware/auth.js`](../backend/middleware/auth.js) — uses the current database PHC on each authenticated staff request instead of a potentially stale token value.
- [`backend/utils/access.js`](../backend/utils/access.js) — fail-closed Health Worker scope when PHC is absent; Navigator claim-queue scope requires an assigned PHC.
- [`backend/controllers/screeningController.js`](../backend/controllers/screeningController.js) — date-only patient serialization in screening details.
- [`backend/controllers/patientPortalController.js`](../backend/controllers/patientPortalController.js) — date-only value in the patient’s own profile.
- [`frontend/src/components/PatientForm.js`](../frontend/src/components/PatientForm.js) — defaults and locks a Health Worker’s PHC, reports missing PHC, and constrains existing field lengths.
- [`frontend/src/translations/en.js`](../frontend/src/translations/en.js), [`frontend/src/translations/te.js`](../frontend/src/translations/te.js), and [`frontend/src/translations/modules/core.js`](../frontend/src/translations/modules/core.js) — localized PHC validation messages.
- [`backend/utils/coordinationTest.js`](../backend/utils/coordinationTest.js) — persistence, assignment, date, and dashboard integration assertions.

## Database/API changes

- No schema changes and no migrations were added or run.
- No new patient database or role-specific store was introduced.
- Existing `POST /api/patients`, `PUT /api/patients/:id`, patient read routes, and `POST /api/patients/:id/consents` are retained. The patient routes now reject invalid inputs and PHC-scope violations; patient date-of-birth responses are consistently date-only.
- Existing duplicate prevention and `client_uuid` replay behavior are preserved.

## Verification

Final results from 2026-11-03:

- `npm run test:coordination` — **85 passed, 0 failed**.
- `npm run test:auth` — **222 passed, 0 failed**.
- `npm run test:e2e` — **20/20 steps passed**.
- `npm run build` — passed; Vite reported the existing large-chunk advisory.
- `npm run check:i18n` — passed; English and Telugu keys covered.
- `node --check` on the changed backend controllers, middleware, access helper, and test — passed.
- Integration assertions queried PostgreSQL directly and matched the inserted patient row, PHC, histories, birth date, consent purposes, and scoped dashboard counts.

An initial integration attempt targeted the already-running API on port 5001, which was still serving pre-change behavior; three new PHC assertions consequently failed. The suite was rerun against a temporary backend on port 5002 loading the changed code, and the final runs above passed. The existing port 5001 process was not stopped or modified.

## Remaining limitations

- The existing offline registration path remains device-local until its already-existing synchronization workflow runs. Offline synchronization changes are outside Phase 2.
- Registration does not create a screening, consent, exposure, or symptom record automatically. Those require the existing consent/screening workflows.
- Existing records with an incorrect PHC were not automatically reassigned. Review any legacy mismatches through an authorized data-correction process.
- The end-to-end script leaves its synthetic patient scenario in PostgreSQL. Three active synthetic rows were verified after the test run: `AD-2026-00186`, `AD-2026-00206`, and `AD-2026-00221`. They were not deleted or altered.
