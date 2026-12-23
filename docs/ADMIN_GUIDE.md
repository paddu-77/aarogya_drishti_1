# District Administrator Guide

## Account administration

Create, activate/deactivate and assign staff roles using the administrative user-management surface. Use named accounts and least privilege; do not share logins. Staff MFA is recommended for privileged roles and must be required only after the enrollment policy is ready.

## Monitoring and audit

Review the health endpoint for database/migration state and integration configuration; a configured or reachable status is not a substitute for a real SMS delivery, AI analysis or video connectivity test. Review append-only audit events for access and clinical action evidence.

District dashboards and exports are aggregate-only, apply small-cell suppression, and are not a patient-record access route. Follow the retention policy for exports.

## Operations

Use [DEPLOYMENT.md](./DEPLOYMENT.md) for deployment configuration and [BACKUP_RESTORE.md](./BACKUP_RESTORE.md) for database, uploaded-file and secret backup handling. Never run the fresh-install `setup-db` or base `schema.sql` workflow against an existing database. Review restore target and approval before any restore operation.

## Release controls

Before a real-patient launch, verify production JWT/encryption/JaaS signing secrets, HTTPS, exact CORS origins, database backup/restore, real OTP delivery, a two-participant Jitsi call across networks, monitoring and clinical/legal approvals. Public `meet.jit.si` is development-only. This workspace has not completed a production deployment.
