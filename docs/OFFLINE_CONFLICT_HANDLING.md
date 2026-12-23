# Offline Conflict Handling

**Date:** 2026-11-03

## Conflict conditions

The sync engine marks a job as `conflict` when:

- The server reports `409 SYNC_ID_CONFLICT` or the existing duplicate-patient conflict.
- The same staff account returns with a role that is not the role which created the encrypted job.
- An encrypted outbox record cannot be decrypted or validated.

The sync engine does not auto-merge, overwrite, or fabricate server data. A retry never changes the original UUID.

## Account and role protection

Local ownership is bound to the verified staff identity, not merely a numeric ID. JWT claims must agree with the locally stored user. Each API request is bound to the token and owner captured when sync began; a changed account/session stops the job sequence.

When the same staff member’s role changes, the original encrypted job remains associated with that staff account. The Sync Center lists it as a generic protected record, without patient name or clinical details. It is not uploaded, retried, or discardable under the new role. “Delete all local data” is disabled in the UI and rejected in the sync service while a role-locked job exists.

## User actions

1. Review the conflict count and the generic last-error message in **Offline & Sync**.
2. Do not clear browser data or discard the record if it is role-locked or unreadable.
3. Contact an administrator to verify the server record and the staff member’s current role/assignment.
4. Retry only ordinary failed or reauthentication-required jobs after correcting the cause.

Automatic retry stops after eight connection failures. Manual Retry resets the attempt count. Validation and authorization failures remain action-required; they are not retried as successful.

## Limits

There is no merge UI or administrator resolution endpoint in this phase. Offline jobs currently create patients and screenings rather than editing an existing patient, so stale-version merge handling is not implemented. Corrupt local records remain stored and visible as conflicts for support review.
