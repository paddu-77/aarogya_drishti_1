# Phase 5B Remaining Issues

## Manual verification still required

- **Authenticated browser flow:** The available browser opened the application, but its stored patient session was expired and the app redirected to login. The patient history request card, Retake Photo navigation, replacement preview, and upload flow therefore still need a signed-in synthetic patient browser check.
- **Camera and mobile devices:** Physical camera permissions, capture behavior, mobile browser compatibility, and retake-before-submit behavior need testing on supported phones/tablets. Automated tests used synthetic uploaded image files only.
- **Team alert delivery:** A new submission appears as pending in existing Medical Officer/Specialist review queues and case/referral views. Queue refresh is required; there is no realtime push/SMS/email notification.

## Functional limitation

Server quality checks detect file validity, resolution/aspect ratio, blur, brightness, and supported glare heuristics. They do not determine whether an image depicts the requested oral region or whether it is clinically adequate. Such assessment remains a human clinical review responsibility; no unrelated-image classifier is claimed.

## Verified status

- Final synthetic requirements suite: **197 passed, 0 failed**.
- English/Telugu translation check: passed.
- Frontend production build: passed.
- Changed backend JavaScript syntax checks: passed.
- API health endpoint: database connected and migrations `001`–`011` applied.
- No patient records, original images, or database tables were deleted or reset for this work.
