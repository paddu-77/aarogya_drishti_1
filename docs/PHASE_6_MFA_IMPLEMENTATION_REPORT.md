# Phase 6 Staff MFA Implementation Report

## Scope and implementation

Staff MFA is implemented in `backend/controllers/authController.js` and
`backend/routes/authRoutes.js`. The API supports:

- `POST /api/auth/mfa/setup`: password reauthentication, a pending TOTP seed,
  and a QR code / `otpauth://` enrollment URI. The pending enrollment expires
  after ten minutes.
- `POST /api/auth/mfa/enable`: password reauthentication and a valid TOTP are
  required before MFA is activated.
- `POST /api/auth/mfa/verify`: completes a password login with a TOTP or an
  unused recovery code.
- `POST /api/auth/mfa/disable`: requires the current password and a valid TOTP.
- `POST /api/auth/mfa/recovery-codes`: requires the current password and TOTP
  and replaces the user's recovery-code set.

MFA seeds are encrypted at rest using the configured data-encryption key.
Recovery codes are high-entropy random values; the database stores only
user-scoped HMAC hashes. Recovery-code consumption and MFA challenge-token
single-use enforcement occur transactionally. MFA setup, enable/disable,
recovery-code regeneration, and recovery-code login are audited.

Recommended roles and required roles are configurable with
`MFA_RECOMMENDED_ROLES` and `MFA_REQUIRED_ROLES`. Required-role enforcement is
checked during login and authenticated requests. Required roles remain empty by
default so existing/demo accounts are not locked out before enrollment.

## Verification

The requirements suite passed **180 checks, 0 failed**, including successful
and failed reauthentication, QR enrollment, TOTP verification, encrypted seed
storage, recovery-code hashing, single-use challenge/recovery codes,
rate-limited failures, owner-only MFA changes, and audit records. See
[`PHASE_6_TEST_REPORT.md`](./PHASE_6_TEST_REPORT.md) for all suite totals.

## Migrations

- `009_phase6_mfa_video_sessions.sql` adds the recovery-code table and indexes.
- `010_phase6_mfa_enrollment_expiry.sql` adds the pending-enrollment expiry
  column using `ADD COLUMN IF NOT EXISTS`.

Both migrations were present in the database migration ledger and the health
endpoint reported migrations applied. They are additive and do not reset or
delete existing data.

## Remaining operational configuration

Set a strong, independently managed `OTP_HASH_SECRET` and
`DATA_ENCRYPTION_KEY` in production. Enroll staff before setting
`MFA_REQUIRED_ROLES`; otherwise users in required roles without enrollment
cannot sign in. Browser screens for setup and login are documented in the
manual verification section of the test report.
