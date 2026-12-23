# Database Persistence Test Report

**Date:** 2026-11-03  
**Database:** Existing PostgreSQL database configured by the project.

## Persistence path

The Express application uses the existing `pg` connection pool in `backend/config/db.js`. Patient registration inserts into the shared `patients` table and uses `RETURNING *` to form its response. The existing patient-code assignment, `uq_patient_identity` duplicate index, and `client_uuid` idempotency index remain in use. The patient registration and consent flows do not create per-role databases.

All selected consent-purpose rows are now inserted within one transaction. If an insertion fails, the transaction is rolled back; the consent API response shape and append-only consent history remain unchanged. Patient row insertion itself is a single PostgreSQL statement. Audit writes retain the project’s existing best-effort audit behavior.

## Database and API changes

- No migration was required or run.
- No tables were dropped, truncated, or replaced.
- No existing patient records were deleted.
- Patient routes validate fields against current database constraints before insertion/update.
- Health Worker patient writes are restricted to the current PHC stored in `users`; conflicting PHC input is rejected.
- Patient date-of-birth is serialized as `YYYY-MM-DD` in patient list/detail/create/update and screening detail responses to avoid timezone-induced calendar-day shifts.
- The patient portal profile serializes the same field as a date-only value.

## Test evidence

- `npm run test:coordination` — **85 passed, 0 failed**. The suite checked persisted values by querying PostgreSQL, including patient code, PHC, date of birth, medical history, previous screening/referral history, and all four consent purposes. It also checked duplicate prevention, PHC restrictions, role-scoped reads, fresh-login visibility, and dashboard count agreement with SQL.
- `npm run test:auth` — **222 passed, 0 failed**.
- `npm run test:e2e` — **20/20 steps passed**, including the end-to-end registration and consent workflow and subsequent screening/referral work.
- `npm run build` — passed.
- `npm run check:i18n` — passed.
- Changed backend JavaScript syntax checks — passed.

The PostgreSQL health endpoint reported `database_connected: true` and `migrations_applied: true` for the existing migrations `001_patient_auth.sql` through `004_coordination_and_registration.sql`. No migration command was executed.

## Safe SQL verification

For a future registration, verify only the required fields with a read-only query:

```sql
SELECT patient_code, is_active, phc, TO_CHAR(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
       medical_history, previous_screening_history, previous_referral_history
FROM patients
WHERE patient_code = 'AD-YYYY-NNNNN';
```

Verify consent rows separately:

```sql
SELECT purpose, consent_given, consent_language, consent_version, created_at
FROM consents
WHERE patient_id = <patient_id>
ORDER BY created_at, id;
```

Do not use the project’s destructive schema setup script to validate persistence.

## Test data and remaining issues

The full e2e test creates synthetic patient scenarios and does not clean them up. The following three rows were queried from PostgreSQL after the run and were still active under `PHC Kondapur`: `AD-2026-00186`, `AD-2026-00206`, and `AD-2026-00221`. Their dates of birth were null. They were not deleted or altered.

The coordination suite deactivates its synthetic patient and temporary test-user rows as part of its established cleanup. Legacy PHC mismatches are not automatically repaired. Offline entries remain local until existing sync succeeds; Phase 3 was not started.
