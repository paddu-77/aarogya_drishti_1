ALTER TABLE image_replacement_requests
  ALTER COLUMN referral_id DROP NOT NULL,
  ALTER COLUMN specialist_id DROP NOT NULL,
  ADD COLUMN requested_by_user_id INT REFERENCES users(id);

UPDATE image_replacement_requests
SET requested_by_user_id = specialist_id
WHERE requested_by_user_id IS NULL;

ALTER TABLE image_replacement_requests
  ALTER COLUMN requested_by_user_id SET NOT NULL;
