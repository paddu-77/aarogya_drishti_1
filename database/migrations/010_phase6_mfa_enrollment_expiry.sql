ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mfa_pending_expires_at TIMESTAMP;
