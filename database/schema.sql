-- AAROGYA DRISHTI database schema
-- Run: createdb aarogya_drishti && psql -d aarogya_drishti -f schema.sql
-- Later changes live in database/migrations (applied by `npm run migrate` / `npm run setup-db`).
DROP TABLE IF EXISTS schema_migrations, revoked_tokens, patient_otp_requests, patient_accounts, audit_events, navigation_tasks, consultations, investigations, appointments, referrals,
  clinical_reviews, ai_analyses, images, screening_symptoms, screening_habits, screenings, consents, patients, users CASCADE;

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL CHECK (role IN ('HEALTH_WORKER','MEDICAL_OFFICER','SPECIALIST','NAVIGATOR','DISTRICT_ADMIN')),
  phc VARCHAR(120),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE patients (
  id SERIAL PRIMARY KEY,
  patient_code VARCHAR(20) NOT NULL UNIQUE,          -- e.g. AD-2026-00001
  full_name VARCHAR(120) NOT NULL,
  age INT CHECK (age BETWEEN 0 AND 120),
  date_of_birth DATE,
  gender VARCHAR(10) NOT NULL CHECK (gender IN ('MALE','FEMALE','OTHER')),
  mobile VARCHAR(10) NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  village VARCHAR(100) NOT NULL,
  habitation VARCHAR(100),
  gram_panchayat VARCHAR(100),
  mandal VARCHAR(100),
  phc VARCHAR(120),
  medical_history TEXT,
  previous_screening_history TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,           -- records are deactivated, never deleted
  created_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
-- Duplicate prevention: same name + mobile + village cannot be registered twice
CREATE UNIQUE INDEX uq_patient_identity ON patients (LOWER(full_name), mobile, LOWER(village));
CREATE INDEX idx_patients_village ON patients(village);

CREATE TABLE consents (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  consent_given BOOLEAN NOT NULL,
  consent_type VARCHAR(40) NOT NULL DEFAULT 'SCREENING_AND_IMAGING',
  witness_name VARCHAR(120),
  recorded_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE screenings (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  health_worker_id INT REFERENCES users(id),
  consent_id INT REFERENCES consents(id),
  status VARCHAR(30) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SUBMITTED','UNDER_REVIEW','REVIEWED','RECAPTURE_REQUESTED','DEFERRED','REFERRED')),
  notes TEXT,
  screening_date TIMESTAMP NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_screenings_patient ON screenings(patient_id);
CREATE INDEX idx_screenings_status ON screenings(status);

CREATE TABLE screening_habits (
  id SERIAL PRIMARY KEY,
  screening_id INT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  habit VARCHAR(40) NOT NULL,
  duration_years NUMERIC(4,1),
  frequency VARCHAR(60),
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (screening_id, habit)
);

CREATE TABLE screening_symptoms (
  id SERIAL PRIMARY KEY,
  screening_id INT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  symptom VARCHAR(40) NOT NULL,
  duration_weeks INT,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (screening_id, symptom)
);

CREATE TABLE images (
  id SERIAL PRIMARY KEY,
  screening_id INT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  patient_id INT NOT NULL REFERENCES patients(id),
  oral_view VARCHAR(20) NOT NULL CHECK (oral_view IN ('TONGUE','INNER_CHEEK','GUMS','PALATE','FLOOR_OF_MOUTH')),
  file_name VARCHAR(200) NOT NULL,
  mime_type VARCHAR(40) NOT NULL,
  file_size INT NOT NULL,
  quality_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (quality_status IN ('PENDING','ACCEPTABLE','POOR')),
  quality_notes TEXT,
  uploaded_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- AI output is stored exactly as returned by the external API (raw_response)
CREATE TABLE ai_analyses (
  id SERIAL PRIMARY KEY,
  screening_id INT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  image_id INT REFERENCES images(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('SUCCESS','FAILED')),
  http_status INT,
  raw_response JSONB,
  error_message TEXT,
  requested_by INT REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Medical Officer review is stored separately from AI output
CREATE TABLE clinical_reviews (
  id SERIAL PRIMARY KEY,
  screening_id INT NOT NULL REFERENCES screenings(id),
  medical_officer_id INT NOT NULL REFERENCES users(id),
  decision VARCHAR(30) NOT NULL CHECK (decision IN ('AGREE_WITH_AI','DISAGREE_WITH_AI','RECAPTURE','DEFER','NO_AI_REVIEWED')),
  clinical_impression VARCHAR(40),
  observations TEXT,
  notes TEXT,
  is_urgent BOOLEAN NOT NULL DEFAULT FALSE,
  signed_name VARCHAR(120) NOT NULL,
  signed_at TIMESTAMP NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE referrals (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  screening_id INT REFERENCES screenings(id),
  medical_officer_id INT REFERENCES users(id),
  specialist_id INT REFERENCES users(id),
  hospital_name VARCHAR(160) NOT NULL,
  specialty VARCHAR(80) NOT NULL,
  reason TEXT NOT NULL,
  priority VARCHAR(10) NOT NULL CHECK (priority IN ('LOW','MEDIUM','HIGH','URGENT')),
  referral_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','ACCEPTED','IN_PROGRESS','COMPLETED','CLOSED')),
  specialist_assessment VARCHAR(30),
  recommendation TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_referrals_status ON referrals(status);

CREATE TABLE appointments (
  id SERIAL PRIMARY KEY,
  referral_id INT REFERENCES referrals(id),
  patient_id INT NOT NULL REFERENCES patients(id),
  specialist_id INT REFERENCES users(id),
  hospital_name VARCHAR(160) NOT NULL,
  appointment_date DATE NOT NULL,
  appointment_time VARCHAR(5) NOT NULL,
  mode VARCHAR(10) NOT NULL DEFAULT 'IN_PERSON' CHECK (mode IN ('IN_PERSON','VIDEO')),
  status VARCHAR(20) NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED','CONFIRMED','COMPLETED','MISSED','CANCELLED','RESCHEDULED')),
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
-- One active booking per hospital slot
CREATE UNIQUE INDEX uq_slot ON appointments (hospital_name, appointment_date, appointment_time)
  WHERE status IN ('REQUESTED','CONFIRMED','RESCHEDULED');

CREATE TABLE investigations (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  referral_id INT REFERENCES referrals(id),
  investigation_type VARCHAR(60) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ADVISED'
    CHECK (status IN ('ADVISED','SCHEDULED','SAMPLE_COLLECTED','REPORT_PENDING','REPORT_RECEIVED','CLINICIAN_REVIEWED')),
  sample_collection_date DATE,
  report_file VARCHAR(200),
  report_summary TEXT,            -- synthetic pathology result (separate from AI)
  doctor_review TEXT,
  next_action TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE consultations (
  id SERIAL PRIMARY KEY,
  appointment_id INT REFERENCES appointments(id),
  patient_id INT NOT NULL REFERENCES patients(id),
  specialist_id INT REFERENCES users(id),
  notes TEXT,
  recommendation TEXT,
  outcome VARCHAR(40),
  is_demo_call BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE navigation_tasks (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  referral_id INT REFERENCES referrals(id),
  navigator_id INT REFERENCES users(id),
  task_type VARCHAR(30) NOT NULL CHECK (task_type IN ('CONTACT','TRANSPORT','REMINDER','INVESTIGATION','TREATMENT_LINKAGE')),
  due_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','DONE','UNREACHABLE')),
  contact_attempts INT NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_events (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id),
  action VARCHAR(60) NOT NULL,
  entity VARCHAR(40) NOT NULL,
  entity_id INT,
  details JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_entity ON audit_events(entity, entity_id);
