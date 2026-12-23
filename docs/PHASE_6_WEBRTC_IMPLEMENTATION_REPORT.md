# Phase 6 WebRTC Implementation Report

## Session authorization and signaling

Video sessions use existing video appointments and are exposed through
`POST /api/video/:appointmentId/session` and the compatibility endpoint
`GET /api/video/:appointmentId/access`. Both require authentication and verify:

- the appointment exists, is video-mode and confirmed/rescheduled;
- the authenticated patient owns the appointment or the clinician is the
  assigned Specialist / an authorized Medical Officer;
- telemedicine consent is currently present.

The server issues short-lived meeting JWTs scoped to the appointment, session,
participant account, role, and host/guest side. Every signaling call rechecks
the authenticated participant, meeting token, session expiry, appointment
authorization, and consent. The client cannot choose a patient identity or
participant role.

Signaling uses:

- `POST /api/video/:appointmentId/signal` for join, offer, answer, ICE candidate,
  and leave events;
- `GET /api/video/:appointmentId/signal?after=...` for the other participant's
  events;
- `POST /api/video/:appointmentId/session/end` to terminate the session.

SDP/candidate payloads are type-checked and size-bounded. Participants must
join before exchanging signaling, only one active participant is admitted per
side, and session creation/join/leave/end events are audited. Media remains
peer-to-peer; the backend does not record audio or video.

## ICE / deployment status

`VIDEO_STUN_URLS`, `VIDEO_TURN_URLS`, and `VIDEO_TURN_SHARED_SECRET` are
supported. TURN credentials are derived server-side and short-lived; the shared
secret is not returned to clients. Health status reports configuration, not
connectivity probes.

At verification time neither STUN nor TURN was configured. Local-network
connectivity may work, but cross-network/production WebRTC connectivity is
**not verified**. Signaling messages are held in process memory, so the current
signaling implementation requires a single API instance and is not suitable
for horizontally scaled deployments without shared signaling storage.

## Verification

`npm run test:requirements` passed **180 checks, 0 failed**. The video checks
cover unconfirmed appointment rejection, role and patient ownership,
appointment-scoped tokens, participant joins, malformed signaling rejection,
message relaying, leave behavior, consent withdrawal, session expiry,
termination, and audit records.

The end-to-end synthetic scenario passed **23/23 steps**, including both
patient and assigned-clinician participation in an appointment-linked video
session and exchange of signaling messages. This verifies server/API
authorization and signaling, not live camera/microphone permissions or
cross-network media connectivity.

Migration `009_phase6_mfa_video_sessions.sql` adds persistent session and
participant records. Migration `010_phase6_mfa_enrollment_expiry.sql` adds the
MFA expiry field. Both are additive.
