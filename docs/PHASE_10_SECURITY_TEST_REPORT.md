# Phase 10 — Security Test Report

## Verified by automated suites

- Six-role authentication/route authorization matrix passed, including denial of patient-role access to staff routes and denial of staff-role access to patient-only routes where specified.
- Patient ownership and assigned-care access assertions passed within the existing authentication, requirements, end-to-end and coordination suites.
- Clinical review, referral, audit, result visibility, image access, and offline idempotency requirements covered by the existing suites passed.
- OTP tests cover dev-mode behavior, expiry, invalid and reused codes, throttling, and patient session creation as part of the authentication suite.
- Sensitive AI raw response is checked as stored internally and omitted from returned patient/staff-facing payloads by regression assertions.
- Exact-origin CORS preflight passed and an unapproved origin received no allow-origin header.

## Totals

The six API suites passed **590 checks with zero failures**. See [PHASE_10_QA_REPORT.md](./PHASE_10_QA_REPORT.md) for the suite breakdown.

## Boundaries

This is regression evidence, not an independent penetration test or a certification. The live browser used a development OTP mode and synthetic accounts. Production secrets, live SMS, external TURN, camera/microphone permissions, TLS termination and real multi-network signaling were not security-tested. No production data was used or altered.

