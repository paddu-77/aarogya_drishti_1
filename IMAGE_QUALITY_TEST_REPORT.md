# Image Quality Test Report

## Server-side validation

Replacement uploads are checked by `backend/utils/imageInspect.js` and `backend/utils/imageQuality.js` before an image row is inserted:

- File signature must be a supported JPEG or PNG and agree with the declared MIME type.
- The image decoder must successfully parse the image; corrupted data is rejected.
- Actual dimensions, EXIF orientation, and aspect ratio are checked. The configured minimum short side defaults to 480 pixels; the maximum dimension is 10,000 pixels and the maximum aspect ratio is 3:1.
- Decoded pixels are sampled and measured for Laplacian sharpness (blur), average brightness (too dark/overexposed), and near-neutral high-intensity glare coverage.
- Frontend quality flags do not override these server checks.

Rejected uploads are removed from temporary storage and do not produce accepted replacement image rows. Rejection metadata is recorded in the existing audit log.

## Automated synthetic results

Final command: `npm run test:requirements` from `backend/`, with the API running on the test port.

| Case | Expected and observed result |
|---|---|
| Good synthetic oral image | Accepted and stored as a new replacement image |
| Dark image | Rejected with `IMAGE_NOT_SUITABLE` |
| Blurred image | Rejected with `BLURRED` pixel-quality flag |
| Glare image | Rejected with `GLARE` pixel-quality flag |
| Undersized image | Rejected with `IMAGE_INVALID` |
| Unsupported/invalid file signature | Rejected with `IMAGE_INVALID` |
| Rejected uploads | No accepted replacement image rows created |
| Duplicate submission after successful upload | Rejected with HTTP 409; no duplicate image row |

The expanded requirements suite completed with **197 passed, 0 failed**. These tests use generated synthetic images, not patient images.

## Limitations

The pixel heuristics determine technical image quality, not whether the image depicts the correct oral anatomy or is clinically adequate. No automatic unrelated-image or oral-region classifier is claimed. Clinical staff must assess the submitted content. Physical-device camera capture, camera permission prompts, and mobile-browser behavior remain unverified; see [PHASE_5B_REMAINING_ISSUES.md](./PHASE_5B_REMAINING_ISSUES.md).
