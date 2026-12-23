# Phase 5B Image Quality Report

## Status

Server-side deterministic image quality validation and the image replacement workflow are implemented and covered by automated backend tests. Full browser acceptance is still outstanding. This report does not claim that automatic oral-region or requested-view classification is implemented.

## Implementation

Screening and replacement uploads are decoded and inspected by `sharp` in `backend/utils/imageQuality.js`. The backend validates actual JPEG/PNG content, decoding, dimensions, aspect ratio, orientation, blur/sharpness, brightness, and glare. The existing upload middleware enforces the 5 MB maximum. Client-provided quality flags do not determine whether an image is accepted.

Invalid or corrupted content is rejected with `400 IMAGE_INVALID`. Valid but unsuitable images are rejected with `422 IMAGE_NOT_SUITABLE`; the uploaded file is removed, no image row is created, and the image is not sent for normal AI analysis. Accepted images retain their quality metrics and provenance in the existing image record. Replacement images are not eligible for AI analysis until a Specialist accepts them.

The capture UI previews unsuitable images and provides a localized warning with retake/cancel actions. Specialist and patient replacement interfaces preserve the prior image and expose patient-facing instructions and status history.

## Persistence and APIs

Additive migration: `database/migrations/008_phase5b_image_replacements.sql`. It adds `image_replacement_requests`, `image_replacement_events`, and a nullable `images.replacement_request_id` link, with constraints and indexes. Existing image rows and files are retained.

Authenticated API routes:

- Specialist, assigned-referral scoped:
  - `GET /api/referrals/:id/image-replacements`
  - `POST /api/referrals/:id/image-replacements`
  - `POST /api/referrals/:id/image-replacements/:requestId/accept`
  - `POST /api/referrals/:id/image-replacements/:requestId/request-another`
- Patient, authenticated patient portal and patient-ownership scoped:
  - `GET /api/patient-portal/image-replacements`
  - `GET /api/patient-portal/image-replacements/:requestId`
  - `POST /api/patient-portal/image-replacements/:requestId/submit`

Previous image content remains served through existing authenticated image access; no public image URL was added. The route-scoped `Cross-Origin-Resource-Policy` image fix was not changed.

## Modified implementation areas

- Backend: image quality utility, screening upload controller, image-replacement controller, referral and patient portal controllers/routes, synthetic requirements and end-to-end tests, and `sharp` dependency manifest/lockfile.
- Frontend: shared quality helper, new screening capture/rejection modal, Specialist referral detail and queue, patient replacement page and notification item, route registration, patient portal styles, and centralized English/Telugu coordination strings.
- Database: additive migration 008.

## Automated verification

The recorded validation run passed **556 checks, 0 failures** across backend smoke, auth, requirements, coordination, e2e, and offline-sync suites. Frontend production build and translation validation also passed. Synthetic fixtures were used; no destructive database commands were run.

## Remaining work

Manual camera/device and desktop/mobile browser acceptance remains to be performed using a working frontend and its configured API. No validated oral-region or requested-view classifier exists in the current FastAPI service, so anatomical suitability and requested-view matching remain guided/manual rather than automatically classified. The dependency installation reported 11 npm audit advisories (9 moderate, 1 high, 1 critical); these were not assessed or remediated as part of this phase.
