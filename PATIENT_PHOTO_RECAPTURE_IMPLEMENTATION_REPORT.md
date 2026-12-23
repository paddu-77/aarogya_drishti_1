# Patient Photo Recapture Implementation Report

## Summary

Connected Medical Officer photo-retake decisions and existing Specialist image requests to the Phase 5B patient image-replacement workflow. Patients can find requests in dashboard notifications and **My Oral Screening History**, review the requesting doctor's name and patient-facing reason/instructions, and open the existing camera/file replacement page.

The existing server-side image inspection, authorization, consent, audit, secure image access, and replacement-history behavior remain in use. Replacement photographs are stored as new image rows; original files are neither overwritten nor deleted.

## Workflow

1. A Specialist creates a request from the assigned referral, using the existing Phase 5B route. A Medical Officer can request a retake while recording the existing `RECAPTURE` clinical decision.
2. The Medical Officer request and clinical review are written in one transaction. The doctor supplies patient-facing reason/instructions separately from the internal clinical decision reason.
3. The patient sees an in-app notification and a request entry under **My Oral Screening History**, including screening date, request status, requesting doctor, reason, and request date. **Retake Photo** opens the existing replacement page.
4. The patient selects or captures a JPG/PNG image. Existing client checks provide immediate feedback; server-side content inspection and image-quality validation remain authoritative. Unsuitable or corrupted images are rejected and are not accepted as replacements.
5. A valid photograph is added as a new image and the request advances to `REPLACEMENT_SUBMITTED`. The Medical Officer review queue and case detail show the submission; assigned Specialists continue to see their pending submissions in the referral workflow.
6. Authorized clinical staff can accept the replacement or request another image. Patients see **Replacement Submitted / Under Review**, **Accepted**, or **Further Retake Required**, with the status history and timestamps.

`Under Review` is a patient-facing display for the existing `REPLACEMENT_SUBMITTED` state; no duplicate workflow status was added to the database.

## Authorization, privacy, and audit

- Patient list/detail/submit endpoints remain behind patient authentication and are constrained by the authenticated patient's own patient ID. Missing or foreign requests return not found.
- Specialist request/review actions remain scoped to the assigned referral. Medical Officer actions require the Medical Officer role and screening access checks.
- Patient-facing retake instructions are distinct from internal clinical review reasons and notes.
- Existing authenticated image delivery remains in place for original and replacement previews.
- Existing image-replacement events and audit records capture request, validation/rejection, submission, review, and status history.
- Existing image-quality checks and consent validation are reused; a replacement must pass server checks before an image row is inserted.

## Database

Applied additive migration `011_patient_photo_recapture.sql`. It allows a Medical Officer request to use the existing Phase 5B request/event tables without requiring a Specialist referral, adds `requested_by_user_id`, and backfills that field for existing requests. No tables or records were dropped, truncated, reset, or deleted.

## Files changed

- `database/migrations/011_patient_photo_recapture.sql` — additive schema support for requests initiated by a Medical Officer.
- `backend/controllers/imageReplacementController.js` — requestor metadata, patient-facing list/detail metadata, and Medical Officer review support for the existing replacement lifecycle.
- `backend/controllers/reviewController.js` — atomically creates a replacement request for an image-backed `RECAPTURE` decision.
- `backend/controllers/screeningController.js` — includes replacement requests in case details and pending replacement counts in the Medical Officer screening queue.
- `backend/controllers/patientPortalController.js` — includes the requesting doctor's name and screening date in patient notifications.
- `backend/routes/screeningRoutes.js` — Medical Officer accept/request-another endpoints scoped to a screening.
- `backend/utils/requirementsTest.js` — synthetic end-to-end coverage for Medical Officer recapture, patient access, quality rejection, submission, staff review, acceptance, and image preservation; made the appointment fixture choose a date with available slots so the complete suite can run repeatedly.
- `frontend/src/pages/CaseReviewPage.js` and `frontend/src/pages/CaseReviewPage.css` — patient-facing recapture fields and Medical Officer review actions.
- `frontend/src/pages/ReviewsPage.js` — visible pending replacement indicator for Medical Officers.
- `frontend/src/pages/patient/MyScreeningsPage.js` — request details and prominent **Retake Photo** action.
- `frontend/src/pages/patient/ImageReplacementPage.js` — doctor/date/status details and the retake action on the existing capture/upload page.
- `frontend/src/pages/patient/NotificationItem.js` — doctor/status details and retake link in patient notifications.
- `frontend/src/pages/patient/PatientPortal.css` — responsive request-card styling.
- `frontend/src/translations/modules/coordination.js` — English and Telugu labels and status text, merged into the centralized language dictionaries.

## Verification

All workflow tests used synthetic patient data.

| Validation | Result |
|---|---:|
| `npm run test:requirements` | **191 passed, 0 failed** |
| Photo-recapture-specific assertions within the suite | Passed: Medical Officer request creation, patient ownership, notification metadata, history list, poor-image rejection, valid submission, Medical Officer queue visibility, acceptance, and original-image preservation |
| `npm run check:i18n` | Passed; 921 static keys checked, English and Telugu dictionaries validated |
| `npm run build` | Passed |
| Modified backend JavaScript `node --check` | Passed |
| Migration `011_patient_photo_recapture.sql` | Applied successfully; health endpoint reported migrations applied |

An initial full test attempt exposed a pre-existing appointment fixture assumption: repeated runs exhausted the chosen date's slots, which caused later appointment assertions to fail and the test to crash. The fixture now searches for two available synthetic slots; the final complete run passed.

## Remaining manual checks

- Test camera capture, operating-system camera permissions, and mobile-browser behavior on supported physical devices. Automated coverage used synthetic uploaded images.
- Verify the live notification/queue refresh behavior in the target deployment. The staff notification is persisted and shown in the review queue on load/refresh; no realtime push or SMS delivery is claimed.
- Confirm production rollout procedures apply migration 011 before deploying the updated API.
