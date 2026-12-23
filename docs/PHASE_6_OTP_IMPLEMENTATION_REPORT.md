# Phase 6 Patient OTP Implementation Report

## Scope and implementation

Patient authentication remains separate from staff JWT login and is served by
`POST /api/patient-auth/send-otp`, `POST /api/patient-auth/verify-otp`, and
`POST /api/patient-auth/select-profile`, with delivery settings exposed by
`GET /api/patient-auth/config`.

- OTPs are generated with a cryptographically secure random-number generator and
  stored as HMAC-SHA256 hashes, keyed by `OTP_HASH_SECRET` or the existing
  `JWT_SECRET` fallback. The plaintext is not stored.
- A new request consumes any outstanding code for that mobile number. Codes
  expire, are single-use, and are consumed using a conditional atomic database
  update. Failed-attempt increments are also conditional, so concurrent
  requests cannot exceed the configured verification limit.
- Per-number cooldown/hourly request limits and per-IP hourly limits are
  configurable. Unregistered and registered numbers receive the same send
  response shape; patient registration is checked only after OTP verification.
- Patient sessions are short-lived JWTs. Shared-phone profile selection is a
  purpose-scoped, short-lived, single-use token bound to profiles attached to
  the verified mobile number.
- OTP delivery status distinguishes a real configured SMS provider from
  development mode. Development OTP output is explicitly labelled and is
  disabled in production. Provider absence is not represented as a successful
  SMS delivery.

## Security settings and external requirements

See `backend/.env.example` for `OTP_HASH_SECRET`, `OTP_TTL_SECONDS`,
`OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_PER_HOUR`,
`OTP_MAX_PER_IP_PER_HOUR`, `OTP_MAX_VERIFY_ATTEMPTS`,
`PATIENT_SESSION_EXPIRES`, and `PATIENT_OTP_DEV_MODE`. Secrets are not included
in this report.

The verified environment was in development OTP mode and had no configured SMS
provider. Consequently, this verifies the labelled development flow, not
production SMS delivery. A provider and its credentials must be configured
before production patient OTP login is enabled.

## Verification

`npm run test:auth` passed **230 checks, 0 failed**. Coverage includes OTP
hash-only persistence, cooldown and hourly limits, invalid and expired codes,
attempt locking, one-time use, unregistered-number response behavior, patient
session ownership, and logout/token revocation. Full suite results are in
[`PHASE_6_TEST_REPORT.md`](./PHASE_6_TEST_REPORT.md).

## Data and migrations

This OTP implementation uses the existing patient OTP and patient account
tables. Phase 6 introduced no destructive database operation; the OTP
verification changes require no additional schema migration beyond the
existing schema.
