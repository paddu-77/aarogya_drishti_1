# Offline Security Report

## Controls retained or improved

- **Authenticated API sync:** All patient, consent, screening, habit/symptom, and photo synchronization continues to use the saved JWT through existing role-protected backend endpoints. A local queue entry is not considered server-authorized or synced until the API accepts it.
- **Session expiry:** Locally restored JWTs must be well-formed, unexpired, and match the saved user ID and role. Expiry clears local authentication and redirects through the existing route guards. The client-side JWT check is only an offline session gate; the backend remains authoritative for signature, revocation, role, and resource authorization.
- **Logout:** Local tokens/user data are cleared immediately. Server revocation is attempted with a five-second timeout; a network failure does not keep the local UI authenticated.
- **Local data:** The existing IndexedDB encrypts JSON and photo Blobs with AES-GCM and uses account-namespaced ownership. Patient/screening cache entries and queue records are only returned after current-owner checks and decryption. Patient accounts and staff accounts do not share the staff offline cache path.
- **No credential persistence:** Passwords and OTPs are not stored in IndexedDB or added to offline jobs. The existing session token remains in localStorage as before and expires according to the signed JWT.
- **Account/role binding:** Outbox jobs retain creator account and role. Sync checks that the current authenticated owner and role still match; a mismatch is held as a conflict rather than uploaded.
- **No unsafe conflict overwrite:** Existing idempotency UUIDs prevent duplicate creation; foreign owner replay conflicts are rejected. Patient profile edits have no offline queue path, so this code does not upload stale offline edits over newer server values.
- **Photo handling:** Photos remain encrypted Blob values. They stay local until the existing authenticated image API confirms upload; no base64 duplication or backend bypass was introduced.
- **AI:** Offline AI results are never generated or presented. The queued AI step runs only after a reachable backend is available; actual analysis is subject to existing advisory and clinical review controls.

## Retention and device threat model

Pending jobs/drafts and their encryption keys are retained after logout to avoid silent loss of unsynchronized clinical work. They remain locked unless the same account has a valid session and correct role. The key is held in the same browser profile; it is not protection against a compromised/unlocked device, malicious browser extension, or code executing in that profile. Shared devices should be physically locked and access to the browser profile controlled. Clearing local data remains an explicit destructive user action with an unsynced-data confirmation.

## Tests and limitations

- Backend authentication suite: **242 passed, 0 failed**. Offline sync suite: **14 passed, 0 failed**; cross-account UUID replay is rejected and writes use authenticated APIs.
- Browser testing confirmed service worker control and offline shell reload, but did not exercise an authenticated local job or account-switch attempt.
- No cryptographic JWT signature validation is possible client-side with the server’s shared secret; decoded expiry/identity claims do not replace backend verification.
- Realtime revocation cannot be learned while offline. A valid unexpired token may therefore continue to expose its owner-scoped local data offline until its signed expiry. Backend revocation is enforced again on the next API request.
- Pending data has no automatic deletion timer; it is preserved to prevent data loss. Deployments should define retention and shared-device procedures.
- Android, rooted-device, browser-profile switching, and physical camera privacy tests remain pending.
