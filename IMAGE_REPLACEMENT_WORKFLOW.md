# Patient Image Replacement Workflow

## Request creation

- **Specialist:** Creates a retake request from an assigned referral through the existing Phase 5B referral workflow.
- **Medical Officer:** Records the existing `RECAPTURE` decision and patient-facing reason/instructions. The replacement request is created in the same transaction.
- Internal clinical review reasoning is separate from patient-facing request reason/instructions.

## Patient journey

1. The patient receives an in-app dashboard notification.
2. The request appears under **Patient Dashboard → My Oral Screening History** with screening date, request status, requesting doctor's name, reason/instructions, and request date.
3. Selecting **Retake Photo** opens the existing image replacement page for that request.
4. The patient can capture/select or upload a JPG/PNG image. A preview is shown; the patient can choose a different image before submission.
5. Client checks provide early feedback. The backend validates the actual uploaded file and pixels independently.
6. A valid upload is stored as a new image linked to the same screening and request. The original image is preserved.

## Review journey

Submitted images appear in the existing Medical Officer case/review queue, and in the assigned Specialist's referral workflow. Authorized staff can accept the replacement or request another. A request for another image returns the patient to the same replacement page.

| Patient-visible status | Database state | Patient action |
|---|---|---|
| Photo Retake Requested | `IMAGE_REQUESTED` | Capture/upload replacement |
| Replacement Submitted / Under Review | `REPLACEMENT_SUBMITTED` | Wait for clinical review |
| Accepted | `IMAGE_ACCEPTED` | No further image action |
| Further Retake Required | `ANOTHER_IMAGE_REQUIRED` | Submit another replacement |

## Authorization and preservation

- Patient APIs scope every request to the authenticated patient's own ID; foreign request IDs return not found.
- Specialist actions require an assigned referral. Medical Officer actions require the appropriate role and screening access.
- Replacement images are inserted as new records and retain a link to the request. Original files are not overwritten or deleted.
- Status events and audit entries record request, rejection, submission, and clinical review.
- A locked status transition rejects repeated or concurrent submissions after a replacement has already been submitted.

## Notifications

The patient notification is in-app. The assigned medical team is made aware through pending-replacement indicators in the existing review queue and case/referral views. No real-time push, email, or SMS delivery is implemented or claimed.

## Validation and tests

The server checks signature/MIME, decoder validity, dimensions/aspect ratio, blur, brightness, and glare. Poor or malformed uploads do not create accepted image rows or proceed to clinical review.

The final synthetic requirements run passed **197 tests, 0 failures**. See [PHASE_5B_IMPLEMENTATION_REPORT.md](./PHASE_5B_IMPLEMENTATION_REPORT.md) and [IMAGE_QUALITY_TEST_REPORT.md](./IMAGE_QUALITY_TEST_REPORT.md) for detailed automated results. Browser/device validation is limited as described in [PHASE_5B_REMAINING_ISSUES.md](./PHASE_5B_REMAINING_ISSUES.md).
