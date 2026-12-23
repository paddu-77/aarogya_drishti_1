# Offline Sync API Documentation

**Date:** 2026-11-03  
**Base path:** `/api`  
**Authentication:** Existing staff JWT bearer token. Existing role, patient ownership, PHC, and workflow checks remain enforced.

## Offline job sequence

### Patient registration

`POST /api/patients` — Health Worker or Medical Officer.

Submit the existing patient registration fields with a stable UUID v4 `client_uuid`. The server validates the payload and uses PostgreSQL uniqueness to make concurrent retries create one patient. A replay by the original creator returns the persisted row; reuse by another creator returns `409 SYNC_ID_CONFLICT`. Existing duplicate-patient detection still applies.

### Consent

`GET /api/patients/:id/consents` reads existing consent status.  
`POST /api/patients/:id/consents` appends consent purposes.

The offline body includes `purposes`, `consent_given`, `language`, `version`, optional `witness_name`, and `client_uuids` keyed by purpose. Consent remains append-only. A retry with the same purpose UUID does not create another row; a UUID belonging to another creator conflicts. Each consent UUID is persisted under the additive migration’s partial unique index.

### Screening creation and completion

| Method and path | Purpose |
|---|---|
| `POST /api/screenings` | Create/replay a screening with `patient_id` and stable `client_uuid`. |
| `PUT /api/screenings/:id/habits` | Replace the screening’s complete habit set and notes transactionally. |
| `PUT /api/screenings/:id/symptoms` | Replace the complete symptom set transactionally. |
| `POST /api/screenings/:id/images` | Upload one multipart image using field `image`; include stable `client_uuid` and existing image metadata. |
| `POST /api/screenings/:id/analyze` | Run the existing advisory AI analysis when requested; an analysis failure does not fabricate a result. |
| `POST /api/screenings/:id/submit` | Submit the screening through the existing review workflow when requested. |

Screening and image UUIDs use PostgreSQL unique constraints for race-safe replay. A replay is accepted only when the existing record has the same creator; cross-creator UUID reuse returns `409 SYNC_ID_CONFLICT`. Image upload permissions and screening access checks remain unchanged.

## Client behavior

The browser saves step progress after each successful API response. It resolves a newly synced offline patient by its client UUID before creating a dependent screening. It uploads photos one by one and clears each local photo blob only after the server acknowledges that image. Requests use the token captured at the start of the sync; if the account, token, or role changes during the sequence, later requests stop rather than continuing under another session.

## Status and error handling

- `pending`: waiting for an online retry.
- `syncing`: currently in progress.
- `waiting_login`: reauthentication required.
- `failed`: action required or automatic retries exhausted.
- `conflict`: duplicate-ID or ownership/role conflict; no merge is attempted.
- `synced`: server acknowledged the job.

Network/server failures receive bounded automatic retries; after eight attempts the user must choose Retry. Authorization/validation errors are not silently treated as success. Existing APIs remain authoritative for role access and patient visibility.
