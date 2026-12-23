# Phase 5B Remaining Issues

## Must complete before claiming end-to-end UI acceptance

1. Run manual patient and Specialist workflows in a browser with the intended frontend/API configuration:
   - Reject and retake an unsuitable image.
   - Submit a replacement from the patient notification.
   - Confirm it in the assigned Specialist referral.
   - Request another image and verify patient-visible status/history.
   - Check camera permissions and responsive layouts on desktop and mobile.
2. The browser smoke attempt could not complete because the frontend at `http://localhost:3002` returned `ERR_CONNECTION_REFUSED`. An attempt to start another API listener on port 5001 found the port already in use; no existing listener was stopped or modified.
3. Add or integrate a validated oral-region/requested-view classifier only if the product requires automatic anatomical suitability checks. The current FastAPI service does not provide that validated capability; do not treat quality metrics as a clinical judgment.
4. Triage the 11 npm audit advisories reported during dependency installation (9 moderate, 1 high, 1 critical) and update dependencies only after assessing compatibility and regression risk.

## Current safeguards and limitations

- Actual image content is decoded and checked server-side; client-supplied quality claims are not trusted.
- Rejected images are not accepted as screening images and are not submitted for normal AI analysis.
- Replacement upload preserves the original and uses authenticated, ownership/assignment-scoped routes.
- The route-scoped cross-origin image response policy was not changed.
- Automated suites, build, and translation validation pass, but these results do not replace browser/device acceptance or clinical validation.
