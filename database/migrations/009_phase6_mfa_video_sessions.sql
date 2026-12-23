CREATE TABLE user_mfa_recovery_codes (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id),
  code_hash VARCHAR(64) NOT NULL,
  used_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, code_hash)
);

CREATE INDEX idx_user_mfa_recovery_available
  ON user_mfa_recovery_codes(user_id, created_at)
  WHERE used_at IS NULL;

CREATE TABLE video_sessions (
  id SERIAL PRIMARY KEY,
  appointment_id INT NOT NULL REFERENCES appointments(id),
  created_by_user_id INT REFERENCES users(id),
  created_by_patient_account_id INT REFERENCES patient_accounts(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP NOT NULL,
  ended_at TIMESTAMP,
  CHECK (
    (created_by_user_id IS NOT NULL AND created_by_patient_account_id IS NULL) OR
    (created_by_user_id IS NULL AND created_by_patient_account_id IS NOT NULL)
  )
);

CREATE INDEX idx_video_sessions_appointment_expiry
  ON video_sessions(appointment_id, expires_at DESC);

CREATE TABLE video_session_participants (
  session_id INT NOT NULL REFERENCES video_sessions(id),
  side VARCHAR(8) NOT NULL CHECK (side IN ('host', 'guest')),
  user_id INT REFERENCES users(id),
  patient_account_id INT REFERENCES patient_accounts(id),
  joined_at TIMESTAMP NOT NULL DEFAULT NOW(),
  left_at TIMESTAMP,
  PRIMARY KEY (session_id, side),
  CHECK (
    (side = 'host' AND user_id IS NOT NULL AND patient_account_id IS NULL) OR
    (side = 'guest' AND user_id IS NULL AND patient_account_id IS NOT NULL)
  )
);

CREATE INDEX idx_video_session_participants_user
  ON video_session_participants(user_id, session_id)
  WHERE user_id IS NOT NULL;
