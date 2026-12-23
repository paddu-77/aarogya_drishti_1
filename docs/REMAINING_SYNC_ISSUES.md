# Remaining Offline Sync Issues

**Date:** 2026-11-03  
**Scope:** Known Phase 3 limits after implementation and testing.

## Operational configuration

- The frontend’s current `.env` points to a separately hosted tunnel API. A local preview on another origin received a CORS preflight failure. Set `VITE_API_URL` to the environment’s backend API and set backend `FRONTEND_URL` to the corresponding frontend origin(s); do not use wildcard origins with credentials. Tunnel URL changes must be reflected in the matching deployment configuration.
- The service worker’s app shell and content-hashed JS/CSS are cached; API requests remain network-only. A stylesheet request failed on an offline reload before the cache-match change; a direct offline CSS fetch then returned 200. The service worker now ignores `Vary` for content-hashed assets and uses cache version v2, but the complete post-activation offline reload was not conclusively confirmed. Verify a clean offline reload on the target browser/device.
- The production build still emits Vite’s existing warning for a ~1.09 MB minified JavaScript chunk. No unrelated code splitting was added.

## Product and workflow limits

- There is no Background Sync API integration. The app syncs on startup, online events, and a 60-second foreground interval while open.
- Existing-patient offline edits and version-based stale-write conflict resolution are not implemented.
- Conflict reconciliation is administrator-assisted; there is no merge/overwrite interface.
- Non-capture staff can inspect a generic role-locked conflict in Sync Center but cannot upload or discard it.
- Local storage remains device/browser-profile bound. AES-GCM protects stored data at rest from casual file access, not from malware or someone using an unlocked browser profile.
- Offline work remains local until the existing authenticated API and PostgreSQL acknowledge it. Device loss before successful sync can lose unsynced work.

## Data and migration

Migration [005_offline_consent_idempotency.sql](../database/migrations/005_offline_consent_idempotency.sql) was applied additively to the configured database. Deployments against other databases must run the project’s existing migration command before accepting offline consent UUIDs.

Test-created records were retained and soft-deactivated where the test workflow supported it. No existing patient rows were deleted, and no destructive database setup was run. Phase 4/offline synchronization expansion has not started.
