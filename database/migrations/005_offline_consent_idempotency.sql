-- Offline consent retries use stable client-generated ids; preserve the append-only consent history.
ALTER TABLE consents ADD COLUMN IF NOT EXISTS client_uuid UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_consents_client_uuid
  ON consents(client_uuid) WHERE client_uuid IS NOT NULL;
