# Phase 5 Clinical Review Report

## Status

The clinical review and release controls described below are implemented and covered by the backend regression/integration suites. This report does not claim complete production or clinical validation: the browser workflows still need manual acceptance testing, and the AI service is not a clinically validated diagnostic model.

## Implemented workflows

### Medical Officer review

- `POST /api/screenings/:id/review` remains restricted to Medical Officers.
- Review access is checked against the screening's patient using the existing patient access policy.
- Decisions include approve, reject, request recapture, request additional images, defer, and the existing AI-related decisions.
- A dedicated `decision_reason` or `reason` and typed signature are required and stored with the reviewer, role, patient, screening, decision, and timestamp. Clinical notes and observations cannot be used as a substitute for the decision reason.
- The screening status and clinical review are written in one transaction. The audit event is in that transaction too.
- AI output remains an advisory; only an explicit Medical Officer `APPROVE` decision marks successful AI advisories approved for possible patient release.
- Specialist referral continues through the existing referral workflow; the review endpoint does not independently create referrals.

### Specialist review and care workflow

- Specialists can list and open only referrals assigned to them.
- Specialist assessment completion requires a reason and is audited.
- Consultations support create, edit, approve, and explicit release actions. Specialists can only perform these actions on consultations assigned to them.
- Investigation/biopsy status, clinician review, approval, and explicit release are available through the existing investigation API.
- Referral, consultation, and investigation editing after a patient release clears patient visibility, records the revocation reason/time, and requires approval and release again.

### Auditability

- Review, referral assessment, consultation, investigation, approval, release, revocation, and patient result-view events are recorded.
- Clinical writes that change review or release state use a database transaction with the audit event.
- Audit details contain action/status metadata and role; clinical text is kept in the appropriate clinical record fields, not copied into generic audit details.

## Files changed

- `database/migrations/007_phase5_clinical_release.sql`
- `backend/controllers/reviewController.js`
- `backend/controllers/referralController.js`
- `backend/controllers/consultationController.js`
- `backend/controllers/investigationController.js`
- `backend/controllers/screeningController.js`
- `backend/controllers/patientPortalController.js`
- `backend/controllers/filesController.js`
- `backend/routes/screeningRoutes.js`
- `backend/routes/referralRoutes.js`
- `backend/routes/consultationRoutes.js`
- `backend/routes/investigationRoutes.js`
- `backend/utils/audit.js`
- `backend/utils/requirementsTest.js`
- `backend/utils/coordinationTest.js`
- `backend/utils/smokeTest.js`
- `backend/utils/e2eScenarioTest.js`
- `frontend/src/pages/CaseReviewPage.js`
- `frontend/src/pages/ReferralDetailPage.js`
- `frontend/src/translations/en.js`
- `frontend/src/translations/te.js`

## Database changes

Migration `007_phase5_clinical_release.sql` is additive. It adds review attribution/reason fields, release-state and approval/revocation metadata, and the `REJECTED` screening status. Existing release timestamps are backfilled to `RELEASED_TO_PATIENT`; previously clinician-reviewed investigations are marked `APPROVED`, not released.

No tables were dropped or truncated, and no existing patient records were deleted.

## Verification

The backend tests covered Medical Officer decisions/reasons, assigned specialist referral access, consultation and investigation approval/release, release revocation after edits, re-release, patient ownership, and audit events. See `PHASE_5_TEST_REPORT.md` for exact commands and counts.

## Out of scope

Phase 5 image replacement and Phase 6 were not started. `REQUEST_ADDITIONAL_IMAGES` records a clinician request; the replacement-upload workflow remains out of scope as instructed.
