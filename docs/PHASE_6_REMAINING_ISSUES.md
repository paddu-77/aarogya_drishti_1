# Phase 6 Remaining Issues and Deployment Checklist

## Not yet production-ready / externally blocked

1. **SMS delivery:** The verified environment is in development OTP mode and
   has no SMS provider configured. Configure a supported SMS provider and
   credentials, set development mode off, and verify delivery/receipt in a
   controlled test before enabling patient OTP login in production.
2. **Required staff MFA:** `MFA_REQUIRED_ROLES` is empty. Enroll the intended
   staff cohort, verify recovery procedures, then set the required roles in
   deployment configuration. Enforcing the policy before enrollment will block
   un-enrolled users, including demo accounts.
3. **Cross-network WebRTC:** Neither STUN nor TURN is configured. Provision
   and validate STUN/TURN infrastructure, configure `VIDEO_STUN_URLS`,
   `VIDEO_TURN_URLS`, and the server-side `VIDEO_TURN_SHARED_SECRET`, and test
   calls across real network boundaries. The application health report only
   confirms configuration; it does not probe ICE connectivity.
4. **Horizontal scaling:** WebRTC signaling is process-memory-backed and
   requires a single API instance. Add shared signaling transport/storage
   before running multiple API instances.
5. **Interactive media acceptance:** Automated backend/E2E tests verify
   appointment authorization and signaling contracts, but browser camera and
   microphone permission flows, reconnect behavior, real peer media, and
   cross-network calls still require manual testing on supported browsers and
   devices.

## Operational security checks

- Keep `DATA_ENCRYPTION_KEY`, `OTP_HASH_SECRET`, JWT signing material, and TURN
  shared secrets in a managed secret store; never place real values in reports
  or logs.
- Use a unique random encryption key in production and protect backups with
  equivalent controls.
- Keep development OTP mode disabled in production.
- Decide and document the intended MFA-required roles before setting
  `MFA_REQUIRED_ROLES`.
- Review the npm dependency audit advisories reported during installation and
  plan compatible dependency updates without weakening existing behavior.

## Data and migrations

Migrations `009_phase6_mfa_video_sessions.sql` and
`010_phase6_mfa_enrollment_expiry.sql` are additive. They were applied and
reported as current by the API health endpoint. No database reset, table drop,
truncate, or destructive migration was run.

## Verification boundary

The recorded automated verification is **578 passed, 0 failed** across the
listed suites/assertions, plus syntax, translation, and production-build checks.
This does not certify external SMS delivery, configured MFA policy rollout,
TURN connectivity, horizontal scaling, or real-world clinical usability.
See [`PHASE_6_TEST_REPORT.md`](./PHASE_6_TEST_REPORT.md) for exact suite counts
and browser-check details.
