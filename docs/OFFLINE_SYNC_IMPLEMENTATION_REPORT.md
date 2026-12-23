# Offline Synchronization Implementation Report

**Date:** 2026-11-03  
**Scope:** Phase 3 offline synchronization only. Phase 4 has not started.

## Summary

Offline patient registrations and screening jobs are kept in the existing encrypted IndexedDB outbox and uploaded through the existing authenticated API. The work preserves patient access controls, staff/PHC scope, append-only consent history, and PostgreSQL records. It adds server-side replay safety for concurrent retries, explicit conflict handling, bounded retries, role-aware local visibility, and refreshes of backend-backed views after synchronization.

The outbox and drafts remain AES-GCM encrypted with a non-extractable browser key. No plaintext fallback was added. API requests are not cached by the service worker.

## Changes

- [frontend/src/services/offlineStore.js](../frontend/src/services/offlineStore.js) — verifies the locally stored user against JWT identity claims, uses a staff-namespaced owner key, preserves legacy records through lazy migration, and surfaces unreadable records instead of silently omitting them.
- [frontend/src/services/syncEngine.js](../frontend/src/services/syncEngine.js) — binds each sync run to its original token and account, refuses uploads after identity/role changes, marks conflicts explicitly, caps automatic retries at eight, emits completion events, and prevents clearing local data while role-locked records exist.
- [frontend/src/pages/NewScreeningPage.js](../frontend/src/pages/NewScreeningPage.js) — attaches stable per-purpose UUIDs to queued consents.
- [frontend/src/pages/SyncCenterPage.js](../frontend/src/pages/SyncCenterPage.js), [frontend/src/components/OfflineBanner.js](../frontend/src/components/OfflineBanner.js), and [frontend/src/translations/modules/offline.js](../frontend/src/translations/modules/offline.js) — show conflicts, allow staff to reach protected role-locked entries without exposing their patient details, and prevent discard/clear actions for those entries in the UI.
- [frontend/src/pages/PatientsPage.js](../frontend/src/pages/PatientsPage.js), [frontend/src/pages/DashboardPage.js](../frontend/src/pages/DashboardPage.js), and [frontend/src/pages/ReviewsPage.js](../frontend/src/pages/ReviewsPage.js) — refresh API-backed patient lists, dashboard data, and review queues when synchronization completes, including across tabs.
- [frontend/src/App.js](../frontend/src/App.js) and [frontend/src/components/Sidebar.js](../frontend/src/components/Sidebar.js) — make Sync Center reachable to staff so protected local work remains visible after a role change.
- [backend/controllers/patientController.js](../backend/controllers/patientController.js) — handles patient and per-purpose consent UUID replays atomically and prevents replaying another creator’s UUID.
- [backend/controllers/screeningController.js](../backend/controllers/screeningController.js) — makes screening and image UUID replays race-safe; performs habit/symptom set replacement transactionally under a screening-row lock.
- [database/migrations/005_offline_consent_idempotency.sql](../database/migrations/005_offline_consent_idempotency.sql) — adds a nullable consent `client_uuid` and a partial unique index. This additive migration was applied to the configured PostgreSQL database; it does not drop, truncate, or delete existing data.
- [backend/utils/offlineSyncTest.js](../backend/utils/offlineSyncTest.js) and [backend/package.json](../backend/package.json) — add focused API/PostgreSQL replay and transaction checks under `npm run test:offline-sync`.
- [frontend/public/sw.js](../frontend/public/sw.js) — uses cache matching that ignores `Vary` for content-hashed assets and increments the service-worker cache version, so cached CSS/JS are available during offline reloads.

## Sync lifecycle

Jobs are created locally only for Health Worker and Medical Officer roles. When online, the foreground sync engine processes them oldest-first. It runs on app start, connectivity restoration, and a 60-second foreground interval. Progress is persisted after each API operation; uploaded photo bytes are removed from the local job after acknowledgement.

After eight automatic connection failures, a job stops retrying automatically and requires a manual retry. Authentication failures wait for sign-in. Duplicate-ID conflicts and role/account changes are kept as conflicts; the client does not merge or overwrite server data.

## Remaining scope limits

- No offline update job for an existing patient is currently implemented, so version-based stale-edit merging is not applicable yet.
- No Background Sync API integration is present; automatic uploads require the app to be open in the foreground.
- Conflicts require administrator-assisted resolution; no merge/overwrite UI was added.
- Offline queues are device-local until the authenticated sync succeeds.

See [OFFLINE_SYNC_TEST_REPORT.md](./OFFLINE_SYNC_TEST_REPORT.md), [SYNC_API_DOCUMENTATION.md](./SYNC_API_DOCUMENTATION.md), [OFFLINE_CONFLICT_HANDLING.md](./OFFLINE_CONFLICT_HANDLING.md), and [REMAINING_SYNC_ISSUES.md](./REMAINING_SYNC_ISSUES.md).
