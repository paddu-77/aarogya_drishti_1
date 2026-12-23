# Phase 5 Remaining Issues

## Verification still needed

- Perform manual browser acceptance testing for Medical Officer, Specialist, and Patient accounts, including approve/release/edit/revoke/re-approve/re-release controls and refresh behavior.
- Confirm production deployment has applied `007_phase5_clinical_release.sql` before deploying the updated backend.
- Validate all workflow wording and patient-visible information with the project’s clinical/privacy stakeholders.

## External and clinical limitations

- The configured AI output remains advisory and must continue to be labeled `DEMO AI – NOT FOR CLINICAL USE` where applicable. These changes do not validate or certify the model clinically.
- SMS, production identity verification, and real external video connectivity still depend on deployment/provider configuration documented elsewhere in the project.
- The Phase 5 image-replacement workflow is intentionally not implemented; `REQUEST_ADDITIONAL_IMAGES` records the request only.
- No real clinical data was used for these tests; end-to-end workflows used synthetic data.

## Completion statement

The tested backend workflows and frontend controls in this report are implemented, and the listed automated suites passed. Phase 5 should not be represented as fully production-accepted until manual role-by-role browser checks and clinical/privacy stakeholder review are complete.
