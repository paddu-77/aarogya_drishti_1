ALTER TABLE referrals
  ADD COLUMN patient_released_at TIMESTAMP,
  ADD COLUMN patient_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE consultations
  ADD COLUMN patient_released_at TIMESTAMP,
  ADD COLUMN patient_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
