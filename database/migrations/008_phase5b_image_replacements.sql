CREATE TABLE image_replacement_requests (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id),
  screening_id INT NOT NULL REFERENCES screenings(id),
  referral_id INT NOT NULL REFERENCES referrals(id),
  original_image_id INT NOT NULL REFERENCES images(id),
  specialist_id INT NOT NULL REFERENCES users(id),
  reason VARCHAR(40) NOT NULL CHECK (reason IN (
    'BLURRED', 'POOR_LIGHTING', 'INCORRECT_ANGLE', 'ORAL_REGION_NOT_VISIBLE',
    'WRONG_IMAGE', 'INCOMPLETE_IMAGE', 'OTHER'
  )),
  other_reason TEXT,
  patient_instructions TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'IMAGE_REQUESTED' CHECK (status IN (
    'IMAGE_REQUESTED', 'REPLACEMENT_SUBMITTED', 'IMAGE_ACCEPTED', 'ANOTHER_IMAGE_REQUIRED'
  )),
  replacement_image_id INT REFERENCES images(id),
  accepted_by INT REFERENCES users(id),
  accepted_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CHECK (char_length(patient_instructions) BETWEEN 1 AND 1000),
  CHECK (reason <> 'OTHER' OR (other_reason IS NOT NULL AND char_length(trim(other_reason)) BETWEEN 1 AND 300))
);

CREATE INDEX idx_image_replacement_patient ON image_replacement_requests(patient_id, created_at DESC);
CREATE INDEX idx_image_replacement_referral ON image_replacement_requests(referral_id, status);

ALTER TABLE images
  ADD COLUMN replacement_request_id INT REFERENCES image_replacement_requests(id);

CREATE INDEX idx_images_replacement_request ON images(replacement_request_id) WHERE replacement_request_id IS NOT NULL;

CREATE TABLE image_replacement_events (
  id SERIAL PRIMARY KEY,
  request_id INT NOT NULL REFERENCES image_replacement_requests(id),
  status VARCHAR(32) NOT NULL CHECK (status IN (
    'IMAGE_REQUESTED', 'REPLACEMENT_SUBMITTED', 'IMAGE_ACCEPTED', 'ANOTHER_IMAGE_REQUIRED'
  )),
  actor_user_id INT REFERENCES users(id),
  actor_patient_account_id INT REFERENCES patient_accounts(id),
  reason VARCHAR(40),
  other_reason TEXT,
  patient_instructions TEXT,
  replacement_image_id INT REFERENCES images(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_image_replacement_events_request ON image_replacement_events(request_id, created_at);
