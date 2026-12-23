# Aarogya Drishti — Final Project Handover

**Status:** verified local demonstration/staging build; **not deployed to production**.  
**Clinical safety:** AI output is advisory and the application is **not for clinical use** without appropriate clinical, legal, privacy and regulatory validation.

## Project documentation

| Handover subject | Reference |
|---|---|
| Architecture and folder structure | [PROJECT_ARCHITECTURE.md](./PROJECT_ARCHITECTURE.md) |
| PostgreSQL entities and relationships | [DATABASE_SCHEMA_OVERVIEW.md](./DATABASE_SCHEMA_OVERVIEW.md) |
| Six-role permissions | [ROLE_PERMISSION_MATRIX.md](./ROLE_PERMISSION_MATRIX.md) |
| Healthcare staff manual | [HEALTHCARE_STAFF_GUIDE.md](./HEALTHCARE_STAFF_GUIDE.md) |
| Patient manual | [PATIENT_USER_GUIDE.md](./PATIENT_USER_GUIDE.md) |
| District administrator guide | [ADMIN_GUIDE.md](./ADMIN_GUIDE.md) |
| API endpoints | [API.md](./API.md) |
| Installation/deployment | [DEPLOYMENT.md](./DEPLOYMENT.md) |
| Backup/recovery | [BACKUP_RESTORE.md](./BACKUP_RESTORE.md) |
| QA, security, roles and limitations | [PHASE_10_QA_REPORT.md](./PHASE_10_QA_REPORT.md), [PHASE_10_SECURITY_TEST_REPORT.md](./PHASE_10_SECURITY_TEST_REPORT.md), [PHASE_10_ROLE_VERIFICATION.md](./PHASE_10_ROLE_VERIFICATION.md), [PHASE_10_REMAINING_ISSUES.md](./PHASE_10_REMAINING_ISSUES.md) |
| Phase 8 performance | [PHASE_8_PERFORMANCE_REPORT.md](./PHASE_8_PERFORMANCE_REPORT.md) |
| Phase 9 deployment/security | [PHASE_9_DEPLOYMENT_REPORT.md](./PHASE_9_DEPLOYMENT_REPORT.md), [PHASE_9_SECURITY_CONFIGURATION.md](./PHASE_9_SECURITY_CONFIGURATION.md) |
| Final evaluation | [PROJECT_EVALUATION.md](./PROJECT_EVALUATION.md) |
| Presentation | [AAROGYA_DRISHTI_PROJECT_HANDOVER.pptx](./AAROGYA_DRISHTI_PROJECT_HANDOVER.pptx) |

## Handover summary

- **Architecture:** React/Vite PWA, Node/Express API, PostgreSQL, existing FastAPI oral-image integration, Nginx static frontend and Caddy TLS proxy. See [PROJECT_ARCHITECTURE.md](./PROJECT_ARCHITECTURE.md).
- **Database:** the local server reports 13/13 migrations applied. Existing data was not reset, dropped or truncated in this work. Use additive migrations only for existing environments.
- **Permissions:** Health Worker, Medical Officer, Specialist, Patient Navigator, District Admin and Patient. Server-side patient scope and release controls are required; see the role matrix.
- **Tests:** 590 backend regression checks passed; frontend build and translations passed. Exact breakdown and browser evidence are in the QA reports.
- **Operations:** backup scripts and deployment instructions exist, but no production backup schedule, current restore drill or deployment was verified.
- **External dependencies:** real SMS is required for production OTP. Jitsi currently defaults to public `meet.jit.si` for development; configure JaaS or secured self-hosted Jitsi for production. A real two-participant call has not been verified. The current development OTP flow is explicitly not real SMS.

## Release gate

Do not treat this handover as production approval. Resolve Phase 9 and Phase 10 remaining issues, rotate/provision production secrets safely, verify external services and TLS, exercise a restore drill on an isolated target, complete all six role workflows, and obtain clinical/privacy/legal approval before using real patient records.
