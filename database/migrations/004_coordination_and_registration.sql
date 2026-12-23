-- 004: registration history, referral navigator assignment, duplicate prevention and lookup indexes.
-- Additive only: new columns, indexes and a derived backfill. No table or row is dropped or deleted.

-- ---------- Registration ----------
ALTER TABLE patients ADD COLUMN IF NOT EXISTS previous_referral_history TEXT;

-- ---------- Referral: navigator responsible for follow-up ----------
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS navigator_id INT REFERENCES users(id);
-- Existing referrals inherit the navigator when all of their follow-up tasks are held by one navigator
UPDATE referrals r SET navigator_id = x.navigator_id
FROM (SELECT referral_id, MIN(navigator_id) AS navigator_id FROM navigation_tasks
      WHERE referral_id IS NOT NULL AND navigator_id IS NOT NULL GROUP BY referral_id HAVING COUNT(DISTINCT navigator_id) = 1) x
WHERE r.id = x.referral_id AND r.navigator_id IS NULL;

-- ---------- Duplicate prevention (created only when existing data already satisfies the rule) ----------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM referrals WHERE status NOT IN ('COMPLETED','CLOSED')
                 GROUP BY patient_id, LOWER(hospital_name), LOWER(specialty) HAVING COUNT(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_referrals_open ON referrals (patient_id, LOWER(hospital_name), LOWER(specialty))
      WHERE status NOT IN ('COMPLETED','CLOSED');
  ELSE
    RAISE NOTICE 'uq_referrals_open not created: existing open duplicate referrals must be reviewed first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM appointments WHERE status IN ('REQUESTED','CONFIRMED','RESCHEDULED')
                 GROUP BY patient_id, hospital_name, appointment_date, mode HAVING COUNT(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_patient_day ON appointments (patient_id, hospital_name, appointment_date, mode)
      WHERE status IN ('REQUESTED','CONFIRMED','RESCHEDULED');
  ELSE
    RAISE NOTICE 'uq_appointments_patient_day not created: existing duplicate active appointments must be reviewed first';
  END IF;
END $$;

-- ---------- Lookup indexes for scoped queries ----------
CREATE INDEX IF NOT EXISTS idx_referrals_patient ON referrals(patient_id);
CREATE INDEX IF NOT EXISTS idx_referrals_navigator ON referrals(navigator_id) WHERE navigator_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_navigation_tasks_patient ON navigation_tasks(patient_id);
CREATE INDEX IF NOT EXISTS idx_navigation_tasks_navigator ON navigation_tasks(navigator_id, status);
CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id, appointment_date);
CREATE INDEX IF NOT EXISTS idx_investigations_patient ON investigations(patient_id);
CREATE INDEX IF NOT EXISTS idx_clinical_reviews_screening ON clinical_reviews(screening_id);
CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);
