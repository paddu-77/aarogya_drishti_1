# Phase 5B Patient Photo Recapture Implementation Report

## Scope and outcome

Connected Medical Officer retake decisions and existing Specialist image requests to the existing Phase 5B patient image-replacement workflow. Patients can find requests in dashboard notifications and **My Oral Screening History**, see the screening and request details, and open the existing capture/upload page. No parallel workflow or new database table was introduced.

The patient page provides camera-capable image selection or file upload, preview, replacement selection before submission, and quality feedback. Replacement submissions use the original screening and request IDs. Server checks remain authoritative; client quality flags are not trusted.

## Workflow and status behavior

1. A Specialist requests a replacement from an assigned referral, or a Medical Officer records the existing `RECAPTURE` review decision with patient-facing reason/instructions. The Medical Officer request is created in the same transaction as the clinical decision.
2. The patient sees an in-app notification and a request card in **My Oral Screening History**, with screening date, current status, requesting doctor, reason/instructions, and request date.
3. **Retake Photo** opens the existing capture/upload interface. Patients can select/capture another image to replace the preview before submitting.
4. The server independently checks file signature, actual image decoding, dimensions/aspect ratio, blur, brightness, and glare. Invalid or unsuitable images are rejected before an image row is inserted or accepted for review.
5. Valid replacements are stored as new image records linked to the existing request and screening. The original photograph and its audit history remain intact.
6. Authorized clinical reviewers see submitted replacements in their existing review queues/case views and can accept them or request another retake.

The patient-visible statuses map to the existing Phase 5B database states:

| Patient-visible status | Existing database status |
|---|---|
| Photo Retake Requested | `IMAGE_REQUESTED` |
| Replacement Submitted / Under Review | `REPLACEMENT_SUBMITTED` |
| Accepted | `IMAGE_ACCEPTED` |
| Further Retake Required | `ANOTHER_IMAGE_REQUIRED` |

`Under Review` is a patient-facing rendering of `REPLACEMENT_SUBMITTED`, not a new database state.

## Security, privacy, and audit

- Patient list, detail, and submit APIs are authenticated and constrain access to the signed-in patient's own `patient_id`. A request belonging to another patient is not found.
- Specialist request/review operations retain assigned-referral checks. Medical Officer actions retain role and screening-access checks.
- Patient-facing reasons and instructions are distinct from internal clinical review notes.
- Existing authenticated image delivery is retained for original and replacement previews.
- Replacement upload takes a row lock before storing a new image and advancing the request, preventing concurrent or repeated submissions from creating duplicate accepted replacements.
- Request, rejection, submission, review, and status history continue through the existing audit/event records.
- No AI analysis is run for a rejected replacement; rejected uploads do not create image records.

## Database and migration

The existing Phase 5B tables from migration `008_phase5b_image_replacements.sql` are reused. The previously applied additive migration `011_patient_photo_recapture.sql` supports Medical Officer-created requests without a Specialist referral and stores the requesting user. The live health endpoint reported migrations `001`–`011` applied. No destructive migration or data reset was performed for this verification.

## Existing implementation reused

- `backend/controllers/imageReplacementController.js` — request lifecycle, patient ownership, file checks, persistence, locking, history, and review.
- `backend/controllers/reviewController.js` — transactional Medical Officer recapture request creation.
- `backend/controllers/screeningController.js` and `backend/controllers/patientPortalController.js` — clinical queue and patient notification/history data.
- `backend/routes/screeningRoutes.js`, `backend/routes/referralRoutes.js`, and `backend/routes/patientPortalRoutes.js` — role-protected actions and patient endpoints.
- `backend/utils/imageInspect.js` and `backend/utils/imageQuality.js` — server-side prechecks and pixel-based quality validation.
- `frontend/src/pages/patient/MyScreeningsPage.js`, `ImageReplacementPage.js`, and `NotificationItem.js` — patient history, capture/preview/upload, and notification.
- `frontend/src/pages/CaseReviewPage.js` and `ReviewsPage.js` — Medical Officer request and replacement review visibility.
- `frontend/src/translations/modules/coordination.js` — English and Telugu workflow labels.

## Changes in this completion pass

- Expanded `backend/utils/requirementsTest.js` to cover blurred, glare, undersized, and invalid-signature replacement uploads; assert rejected images create no accepted image rows; and assert repeated submission returns conflict without a duplicate image row.
- Corrected the `backend/utils/imageInspect.js` header comment to distinguish signature/dimension prechecks from pixel-quality analysis performed by `imageQuality.js`.
- Updated `frontend/src/pages/patient/ImageReplacementPage.js` to clear the previous valid preview/file when a new selection is made, so a rejected new selection cannot leave an older image ready to submit.
- Added this report and the associated image quality, workflow, and remaining-issues reports.

## Verification

All automated workflow data was synthetic.

| Check | Result |
|---|---:|
| First requirements run before adding the final three quality assertions | 194 passed, 0 failed |
| Final `npm run test:requirements` | **197 passed, 0 failed** |
| Focused replacement assertions in final requirements run | Passed: ownership, notification/history details, poor/dark, blur, glare, undersized, invalid signature, rejected-upload persistence, valid submission, duplicate submission, clinician review, acceptance, and original image preservation |
| `npm run check:i18n` | Passed; 921 static keys checked, with English and Telugu dictionaries validated |
| `npm run build` | Passed; Vite production build completed |
| `node --check` on changed backend JavaScript | Passed |
| API `/health` | Database connected; migrations `001`–`011` reported applied |

The browser loaded the application, but the available patient browser session was expired and redirected to login. Consequently, the authenticated retake screen and live camera/file-selection interaction were **not** verified manually. See [PHASE_5B_REMAINING_ISSUES.md](./PHASE_5B_REMAINING_ISSUES.md).
