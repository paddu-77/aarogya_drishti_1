ALTER TABLE clinical_reviews
  ADD COLUMN decision_reason TEXT,
  ADD COLUMN patient_id INTEGER REFERENCES patients(id),
  ADD COLUMN reviewer_role VARCHAR(30);

ALTER TABLE clinical_reviews
  DROP CONSTRAINT IF EXISTS clinical_reviews_decision_check;

ALTER TABLE clinical_reviews
  ADD CONSTRAINT clinical_reviews_decision_check
  CHECK (decision IN (
    'AGREE_WITH_AI', 'DISAGREE_WITH_AI', 'RECAPTURE', 'DEFER', 'NO_AI_REVIEWED',
    'APPROVE', 'REJECT', 'REQUEST_ADDITIONAL_IMAGES'
  ));

UPDATE clinical_reviews cr
SET patient_id=s.patient_id, reviewer_role='MEDICAL_OFFICER'
FROM screenings s
WHERE s.id=cr.screening_id;

ALTER TABLE clinical_reviews
    ALTER COLUMN patient_id SET NOT NULL,
    ALTER COLUMN reviewer_role SET NOT NULL;

ALTER TABLE screenings
  DROP CONSTRAINT IF EXISTS screenings_status_check;

ALTER TABLE screenings
  ADD CONSTRAINT screenings_status_check
  CHECK (status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REVIEWED', 'REJECTED', 'RECAPTURE_REQUESTED', 'DEFERRED', 'REFERRED'));

ALTER TABLE referrals
  ADD COLUMN assessment_reason TEXT,
  ADD COLUMN patient_release_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN patient_release_reason TEXT,
  ADD COLUMN patient_approved_at TIMESTAMP,
  ADD COLUMN patient_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_approval_reason TEXT,
  ADD COLUMN patient_release_revoked_at TIMESTAMP,
  ADD COLUMN patient_release_revocation_reason TEXT;

UPDATE referrals
SET patient_release_status = CASE
  WHEN patient_released_at IS NOT NULL THEN 'RELEASED_TO_PATIENT'
  WHEN assessment_completed_at IS NOT NULL THEN 'APPROVED'
  WHEN status IN ('ACCEPTED', 'IN_PROGRESS') THEN 'UNDER_REVIEW'
  ELSE 'DRAFT'
END;

ALTER TABLE referrals
  ADD CONSTRAINT referrals_patient_release_status_check
  CHECK (patient_release_status IN (
    'DRAFT', 'UNDER_REVIEW', 'APPROVED', 'RELEASED_TO_PATIENT', 'RELEASE_REVOKED', 'UPDATED_RESULT'
  ));

ALTER TABLE consultations
  ADD COLUMN clinical_action_reason TEXT,
  ADD COLUMN patient_release_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN patient_release_reason TEXT,
  ADD COLUMN patient_approved_at TIMESTAMP,
  ADD COLUMN patient_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_approval_reason TEXT,
  ADD COLUMN patient_release_revoked_at TIMESTAMP,
  ADD COLUMN patient_release_revocation_reason TEXT;

UPDATE consultations
SET patient_release_status = CASE
  WHEN patient_released_at IS NOT NULL THEN 'RELEASED_TO_PATIENT'
  WHEN notes IS NOT NULL OR outcome IS NOT NULL THEN 'UNDER_REVIEW'
  ELSE 'DRAFT'
END;

ALTER TABLE consultations
  ADD CONSTRAINT consultations_patient_release_status_check
  CHECK (patient_release_status IN (
    'DRAFT', 'UNDER_REVIEW', 'APPROVED', 'RELEASED_TO_PATIENT', 'RELEASE_REVOKED', 'UPDATED_RESULT'
  ));

ALTER TABLE investigations
  ADD COLUMN clinical_action_reason TEXT,
  ADD COLUMN patient_released_at TIMESTAMP,
  ADD COLUMN patient_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_release_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN patient_release_reason TEXT,
  ADD COLUMN patient_approved_at TIMESTAMP,
  ADD COLUMN patient_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_approval_reason TEXT,
  ADD COLUMN patient_release_revoked_at TIMESTAMP,
  ADD COLUMN patient_release_revocation_reason TEXT;

UPDATE investigations
SET patient_release_status = CASE
  WHEN status = 'CLINICIAN_REVIEWED' THEN 'APPROVED'
  WHEN status IN ('REPORT_RECEIVED', 'REPORT_PENDING') THEN 'UNDER_REVIEW'
  ELSE 'DRAFT'
END;

ALTER TABLE investigations
  ADD CONSTRAINT investigations_patient_release_status_check
  CHECK (patient_release_status IN (
    'DRAFT', 'UNDER_REVIEW', 'APPROVED', 'RELEASED_TO_PATIENT', 'RELEASE_REVOKED', 'UPDATED_RESULT'
  ));

ALTER TABLE ai_analyses
  ADD COLUMN patient_released_at TIMESTAMP,
  ADD COLUMN patient_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_release_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN patient_release_reason TEXT,
  ADD COLUMN patient_approved_at TIMESTAMP,
  ADD COLUMN patient_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN patient_approval_reason TEXT,
  ADD COLUMN patient_release_revoked_at TIMESTAMP,
  ADD COLUMN patient_release_revocation_reason TEXT;

ALTER TABLE ai_analyses
  ADD CONSTRAINT ai_analyses_patient_release_status_check
  CHECK (patient_release_status IN (
    'DRAFT', 'UNDER_REVIEW', 'APPROVED', 'RELEASED_TO_PATIENT', 'RELEASE_REVOKED', 'UPDATED_RESULT'
  ));
