# Phase 9 — Remaining Issues

- No production deployment or external HTTPS/domain verification was performed.
- Current local environment is development mode; the production JWT secret strength check failed. Replace secrets with unique high-entropy values held in a secret manager.
- No real SMS provider is configured; production OTP delivery remains blocked.
- STUN/TURN is not configured; calls are limited to networks where direct connectivity succeeds. Production WebRTC connectivity is unverified.
- Video signaling uses in-memory single-instance state and is not ready for multiple API replicas.
- A production PostgreSQL endpoint, backup schedule, off-host encrypted retention, and current restore drill remain to be configured and verified.
- Real external monitoring/alerting and production log-retention policies remain to be set up.
- AI health indicates the local configured endpoint is reachable, not that a production provider or clinical model is validated.

