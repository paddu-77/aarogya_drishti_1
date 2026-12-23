# Phase 5 Patient Result Release Workflow

## Release states

Persisted state codes are `DRAFT`, `UNDER_REVIEW`, `APPROVED`, `RELEASED_TO_PATIENT`, `RELEASE_REVOKED`, and `UPDATED_RESULT`. The English and Telugu UI label these states for users.

| State | Meaning | Patient visibility |
|---|---|---|
| `DRAFT` | Clinical information is being assembled | Hidden |
| `UNDER_REVIEW` | Awaiting clinician review | Hidden |
| `APPROVED` | Authorized clinician approved the current content | Hidden |
| `RELEASED_TO_PATIENT` | Clinician explicitly released the current content | Only released fields are visible |
| `RELEASE_REVOKED` | Previously released content was edited; release metadata is cleared | Hidden |
| `UPDATED_RESULT` | Content changed and requires renewed review | Hidden |

## Entity workflows

### AI advisory

1. New analysis starts in `DRAFT`.
2. Screening submission moves successful analyses to `UNDER_REVIEW`.
3. A Medical Officer's explicit `APPROVE` review moves successful analyses to `APPROVED`.
4. An authorized Medical Officer or assigned Specialist calls `POST /api/screenings/:screeningId/ai-analyses/:analysisId/release-to-patient` with a reason.
5. Patient output includes only approved-and-released advisory fields. It never includes `raw_response`.

### Specialist referral

1. A new referral starts in `UNDER_REVIEW`.
2. Completing the specialist assessment stores the assessment reason and approval attribution.
3. `POST /api/referrals/:id/approve-result` approves a changed/revoked assessment.
4. `POST /api/referrals/:id/release-to-patient` releases the current approved assessment and requires a reason.
5. Editing assessment or recommendation revokes the existing release, clears prior approval metadata, and records the revocation reason/time. Approval and explicit release are required again.

### Consultation

1. A new consultation starts in `UNDER_REVIEW`.
2. `POST /api/consultations/:id/approve` records clinician approval and its reason.
3. `POST /api/consultations/:id/release-to-patient` requires approval and a release reason.
4. Editing notes/outcome revokes a prior release. The patient portal never returns internal consultation notes; it returns the outcome only after release.

### Investigation / biopsy

1. Report receipt and diagnostic status remain visible as workflow status, but report content is hidden.
2. Setting `CLINICIAN_REVIEWED` with a review record marks the result approved; the update requires a reason or clinician review text.
3. `POST /api/investigations/:id/approve-result` supports explicit re-approval following an edit/revocation.
4. `POST /api/investigations/:id/release-to-patient` requires approval and a reason.
5. Editing released report content clears patient visibility, records revocation metadata, and requires approval/release again.
6. Patient report-file links require the same explicit release condition.

## Authorization and privacy

- Patient IDs come from the verified patient token in portal handlers; patient-supplied IDs are not used to select portal records.
- Referral/consultation/investigation actions enforce staff roles, PHC/patient access, and specialist assignment.
- Release metadata and explicit state are checked at the API boundary.
- Patient-facing SQL selects do not include raw AI provider responses, clinician-only review observations, consultation notes, or unreleased assessments.
- Patient result reads are audited where supported.
