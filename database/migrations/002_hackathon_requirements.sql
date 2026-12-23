-- 002: hackathon requirement gaps (offline sync, image quality, AI transparency, consent purposes,
-- referral/appointment workflow, diagnosis & treatment linkage, navigation, security).
-- Additive only: new columns/tables, widened CHECK constraints, append-only triggers. No table or row is dropped.

-- ---------- Append-only protection ----------
-- Rows of protected tables cannot be updated or deleted. A database administrator can run maintenance inside a
-- transaction with: SET LOCAL app.allow_maintenance = 'on';
CREATE OR REPLACE FUNCTION ad_prevent_modification() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.allow_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

-- ---------- 1. Offline sync: client-generated ids make retries idempotent ----------
ALTER TABLE patients ADD COLUMN IF NOT EXISTS client_uuid UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_client_uuid ON patients(client_uuid) WHERE client_uuid IS NOT NULL;
ALTER TABLE screenings ADD COLUMN IF NOT EXISTS client_uuid UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_screenings_client_uuid ON screenings(client_uuid) WHERE client_uuid IS NOT NULL;
ALTER TABLE images ADD COLUMN IF NOT EXISTS client_uuid UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_images_client_uuid ON images(client_uuid) WHERE client_uuid IS NOT NULL;

-- ---------- 2. Image quality and annotation ----------
ALTER TABLE images ADD COLUMN IF NOT EXISTS sha256 CHAR(64);
ALTER TABLE images ADD COLUMN IF NOT EXISTS width INT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS height INT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS quality_flags JSONB;
ALTER TABLE images ADD COLUMN IF NOT EXISTS body_site VARCHAR(40);
ALTER TABLE images ADD COLUMN IF NOT EXISTS annotation JSONB;

-- ---------- 3. AI transparency ----------
ALTER TABLE ai_analyses DROP CONSTRAINT IF EXISTS ai_analyses_status_check;
ALTER TABLE ai_analyses ADD CONSTRAINT ai_analyses_status_check CHECK (status IN ('SUCCESS','FAILED','SKIPPED'));
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS provider VARCHAR(120);
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS model_version VARCHAR(80);
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS model_provenance TEXT;
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS outcome VARCHAR(30);
ALTER TABLE ai_analyses DROP CONSTRAINT IF EXISTS ai_analyses_outcome_check;
ALTER TABLE ai_analyses ADD CONSTRAINT ai_analyses_outcome_check
  CHECK (outcome IS NULL OR outcome IN ('IMAGE_INSUFFICIENT','SUSPICIOUS_FOR_REVIEW','NO_SUSPICIOUS_FINDING','INDETERMINATE','FAILED'));
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS structured_output JSONB;
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS image_quality VARCHAR(20);
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 1;
ALTER TABLE ai_analyses ADD COLUMN IF NOT EXISTS localization JSONB;
UPDATE ai_analyses SET outcome = 'FAILED' WHERE outcome IS NULL AND status = 'FAILED';

-- ---------- 4. Consent per purpose (history is append-only) ----------
ALTER TABLE consents ADD COLUMN IF NOT EXISTS purpose VARCHAR(40);
ALTER TABLE consents ADD COLUMN IF NOT EXISTS consent_language VARCHAR(5);
ALTER TABLE consents ADD COLUMN IF NOT EXISTS consent_version VARCHAR(20);
UPDATE consents SET purpose = 'LEGACY_SCREENING_AND_IMAGING', consent_language = 'en', consent_version = 'legacy' WHERE purpose IS NULL;
ALTER TABLE consents DROP CONSTRAINT IF EXISTS consents_purpose_check;
ALTER TABLE consents ADD CONSTRAINT consents_purpose_check
  CHECK (purpose IN ('CLINICAL_EXAMINATION','ORAL_PHOTOGRAPHY','TELEMEDICINE','DATA_PROCESSING','LEGACY_SCREENING_AND_IMAGING'));
CREATE INDEX IF NOT EXISTS idx_consents_patient_purpose ON consents(patient_id, purpose, created_at DESC);
DROP TRIGGER IF EXISTS trg_consents_append_only ON consents;
CREATE TRIGGER trg_consents_append_only BEFORE UPDATE OR DELETE ON consents FOR EACH ROW EXECUTE FUNCTION ad_prevent_modification();

-- ---------- 5. Referral and appointment workflow ----------
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS hospital_confirmed_at TIMESTAMP;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS hospital_confirmed_by INT REFERENCES users(id);
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS hospital_reference VARCHAR(80);
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS assessment_completed_at TIMESTAMP;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS assessment_completed_by INT REFERENCES users(id);
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS due_by DATE;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS escalation_note TEXT;
UPDATE referrals SET due_by = referral_date + CASE priority WHEN 'URGENT' THEN 3 WHEN 'HIGH' THEN 7 WHEN 'MEDIUM' THEN 14 ELSE 30 END
  WHERE due_by IS NULL;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS attendance_marked_at TIMESTAMP;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS attendance_marked_by INT REFERENCES users(id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS missed_reason VARCHAR(40);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS missed_note TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

CREATE TABLE IF NOT EXISTS reminders (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  appointment_id INT REFERENCES appointments(id),
  referral_id INT REFERENCES referrals(id),
  task_id INT REFERENCES navigation_tasks(id),
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('SMS','PHONE_CALL','IN_PERSON')),
  language VARCHAR(5) NOT NULL CHECK (language IN ('en','te')),
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('SENT','FAILED','RECORDED')),
  provider_note TEXT,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reminders_patient ON reminders(patient_id, created_at DESC);

-- ---------- 6. Diagnosis categories and treatment linkage ----------
CREATE TABLE IF NOT EXISTS diagnoses (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  referral_id INT REFERENCES referrals(id),
  investigation_id INT REFERENCES investigations(id),
  category VARCHAR(40) NOT NULL CHECK (category IN ('SCREEN_POSITIVE','CLINICAL_SUSPICION','CLINICIAN_ASSESSED_PRECANCER',
    'PATHOLOGY_CONFIRMED_MALIGNANCY','NO_MALIGNANCY_ON_PATHOLOGY')),
  summary TEXT,
  is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
  entered_by INT NOT NULL REFERENCES users(id),
  entered_role VARCHAR(30) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_diagnoses_patient ON diagnoses(patient_id, created_at DESC);
DROP TRIGGER IF EXISTS trg_diagnoses_append_only ON diagnoses;
CREATE TRIGGER trg_diagnoses_append_only BEFORE UPDATE OR DELETE ON diagnoses FOR EACH ROW EXECUTE FUNCTION ad_prevent_modification();

CREATE TABLE IF NOT EXISTS treatments (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  referral_id INT REFERENCES referrals(id),
  diagnosis_id INT REFERENCES diagnoses(id),
  status VARCHAR(30) NOT NULL CHECK (status IN ('PLANNED','REFERRED_FOR_TREATMENT','STARTED','COMPLETED','DECLINED','LOST_TO_FOLLOW_UP')),
  facility VARCHAR(160),
  started_on DATE,
  completed_on DATE,
  next_followup_date DATE,
  notes TEXT,
  updated_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_treatments_patient ON treatments(patient_id);

-- ---------- 7. Patient navigation ----------
ALTER TABLE navigation_tasks DROP CONSTRAINT IF EXISTS navigation_tasks_status_check;
ALTER TABLE navigation_tasks ADD CONSTRAINT navigation_tasks_status_check CHECK (status IN ('OPEN','IN_PROGRESS','DONE','UNREACHABLE','LOST_CONTACT'));
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP;
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS escalation_note TEXT;
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS transport_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS transport_arranged BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS missed_reason VARCHAR(40);
ALTER TABLE navigation_tasks ADD COLUMN IF NOT EXISTS lost_contact_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS contact_attempts (
  id SERIAL PRIMARY KEY,
  task_id INT NOT NULL REFERENCES navigation_tasks(id),
  patient_id INT NOT NULL REFERENCES patients(id),
  attempted_by INT NOT NULL REFERENCES users(id),
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('PHONE','HOME_VISIT','SMS')),
  outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('REACHED','NO_ANSWER','WRONG_NUMBER','SWITCHED_OFF','REFUSED','RESCHEDULED')),
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_attempts_task ON contact_attempts(task_id, created_at DESC);
DROP TRIGGER IF EXISTS trg_contact_attempts_append_only ON contact_attempts;
CREATE TRIGGER trg_contact_attempts_append_only BEFORE UPDATE OR DELETE ON contact_attempts FOR EACH ROW EXECUTE FUNCTION ad_prevent_modification();

-- ---------- 9. Security ----------
CREATE TABLE IF NOT EXISTS login_attempts (
  id SERIAL PRIMARY KEY,
  identifier VARCHAR(200) NOT NULL,
  ip VARCHAR(64),
  success BOOLEAN NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_identifier ON login_attempts(identifier, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at DESC);

ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP;

ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS ip VARCHAR(64);
DROP TRIGGER IF EXISTS trg_audit_append_only ON audit_events;
CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION ad_prevent_modification();
