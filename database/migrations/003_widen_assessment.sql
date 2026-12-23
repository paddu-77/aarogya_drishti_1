-- 003: specialist assessments are free text; the original VARCHAR(30) truncated real assessments. Widening is non-destructive.
ALTER TABLE referrals ALTER COLUMN specialist_assessment TYPE TEXT;
