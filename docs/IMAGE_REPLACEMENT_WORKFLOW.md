# Image Replacement Workflow

## Lifecycle

1. A Specialist opens an assigned referral and requests a replacement against an image in that referral's screening.
2. The Specialist selects a patient-facing reason and supplies instructions. The request and initial status event are stored transactionally and audited.
3. The patient sees an in-app notification and opens the dedicated replacement page. The patient can view the authorized previous image and request details.
4. The patient submits a replacement through the authenticated patient portal. The backend verifies ownership and actual image content, then attaches the new image to the request without overwriting the original.
5. The Specialist reviews the replacement in the assigned referral and either accepts it or requests another image with new patient-facing instructions.
6. Patient notifications and the request history reflect each state change.

## Patient-visible states

- `IMAGE_REQUESTED` — Image Requested
- `REPLACEMENT_SUBMITTED` — Replacement Submitted
- `IMAGE_ACCEPTED` — Image Accepted
- `ANOTHER_IMAGE_REQUIRED` — Another Image Required

Each event is timestamped. Reasons and instructions are patient-facing; internal clinician notes are not returned by the patient replacement endpoints.

## Authorization and audit

Specialist operations first verify that the authenticated Specialist is assigned to the referral. Patient list/detail/upload operations scope the query to the patient associated with the authenticated patient account. Uploads are validated on the server and stored as new image records; prior images and status events remain available for authorized review.

Request creation, replacement submission, Specialist decisions, and image access are recorded through the existing audit facilities. Related state and event writes use a database transaction.

## API reference

Specialist routes under `/api/referrals`:

- `GET /:id/image-replacements`
- `POST /:id/image-replacements`
- `POST /:id/image-replacements/:requestId/accept`
- `POST /:id/image-replacements/:requestId/request-another`

Patient routes under `/api/patient-portal`:

- `GET /image-replacements`
- `GET /image-replacements/:requestId`
- `POST /image-replacements/:requestId/submit` with multipart field `image`

All routes require authentication; Specialist routes additionally require the Specialist role and assigned referral, and patient routes are mounted behind the Patient role authorization.

## Database

Migration `database/migrations/008_phase5b_image_replacements.sql` creates the request and event tables, constrains supported reasons and statuses, and adds a nullable link from an image to its replacement request. It is additive and does not remove or rewrite existing images.
