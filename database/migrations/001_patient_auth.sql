-- 001: Patient portal authentication (mobile OTP) and token revocation.
-- Additive only: no existing table, row or staff account is changed or removed.
-- Apply with: cd backend && npm run migrate

-- One login account per patient record. Linked to an existing patients row; never duplicated.
CREATE TABLE IF NOT EXISTS patient_accounts (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL UNIQUE REFERENCES patients(id),
  mobile VARCHAR(10) NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  preferred_language VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en','te')),
  last_login_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_patient_accounts_mobile ON patient_accounts(mobile);

-- OTP requests. Only an HMAC-SHA256 hash of the code is stored, never the code itself.
CREATE TABLE IF NOT EXISTS patient_otp_requests (
  id SERIAL PRIMARY KEY,
  mobile VARCHAR(10) NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  otp_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  consumed_at TIMESTAMP,
  delivery_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING','SENT','FAILED','DEV_MODE')),
  provider VARCHAR(30),
  request_ip VARCHAR(64),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_otp_mobile_created ON patient_otp_requests(mobile, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_ip_created ON patient_otp_requests(request_ip, created_at DESC);

-- Logged-out JWTs (by jti) are rejected until they would have expired anyway.
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti VARCHAR(64) PRIMARY KEY,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Patient actions are audited against the patient account (staff actions keep using user_id).
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS patient_account_id INT REFERENCES patient_accounts(id);
