// Appointment-authorized WebRTC signalling. Audio/video media stays peer-to-peer and is not recorded.
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { pool, query } = require("../config/db");
const { canAccessPatient } = require("../utils/access");
const { missingConsents } = require("../utils/consent");
const { auditInTransaction } = require("../utils/audit");
const { signToken, verifyToken } = require("../utils/tokens");

const rooms = new Map();
const ROOM_TTL_MS = 30 * 60 * 1000;
const SIGNAL_TYPES = ["join", "offer", "answer", "candidate", "leave"];

function boundedInt(name, fallback, min, max) {
  const parsed = Number.parseInt(process.env[name], 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function jitsiSettings() {
  const appId = String(process.env.JITSI_JAAS_APP_ID || "").trim();
  const keyId = String(process.env.JITSI_JAAS_KEY_ID || "").trim();
  const privateKey = String(process.env.JITSI_JAAS_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  const domain = String(process.env.JITSI_DOMAIN || (appId ? "8x8.vc" : "meet.jit.si"))
    .trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const jaasEnabled = !!(appId || keyId || privateKey);
  const jaasConfigured = !!(appId && keyId && privateKey);
  const domainValid = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(domain);
  const jaasDomainValid = ["8x8.vc", "stage.8x8.vc"].includes(domain.toLowerCase());
  return {
    domain: domain,
    jaasEnabled: jaasEnabled,
    jaasConfigured: jaasConfigured,
    configured: domainValid && (!jaasEnabled || (jaasConfigured && jaasDomainValid)) &&
      (domain.toLowerCase() !== "8x8.vc" || jaasConfigured),
    appId: appId,
    keyId: keyId,
    privateKey: privateKey,
    publicInstance: domain.toLowerCase() === "meet.jit.si",
  };
}

function jaasToken(req, settings, roomName, session) {
  if (!settings.jaasEnabled) return null;
  const expiresAt = Math.floor(new Date(session.expires_at).getTime() / 1000);
  return jwt.sign({
    aud: "jitsi",
    iss: "chat",
    sub: settings.appId,
    room: roomName,
    nbf: Math.floor(Date.now() / 1000) - 5,
    exp: expiresAt,
    context: {
      user: {
        id: String(req.user.role) + ":" + String(req.user.id),
        name: String(req.user.full_name || req.user.name || req.user.email || req.user.role).slice(0, 120),
        moderator: req.user.role === "PATIENT" ? "false" : "true",
      },
      features: {
        recording: false,
        livestreaming: false,
        transcription: false,
      },
      room: { regex: false },
    },
  }, settings.privateKey, {
    algorithm: "RS256",
    header: { kid: settings.appId + "/" + settings.keyId, typ: "JWT" },
  });
}

function safeStunServers() {
  return String(process.env.VIDEO_STUN_URLS || "").split(",").map(function (value) {
    return value.trim();
  }).filter(function (url) {
    return /^(stun|stuns):/i.test(url) && !url.includes("@");
  }).map(function (url) { return { urls: url }; });
}

function iceServers(userId) {
  const servers = safeStunServers();
  const urls = String(process.env.VIDEO_TURN_URLS || "").split(",").map(function (value) { return value.trim(); }).filter(Boolean);
  const secret = process.env.VIDEO_TURN_SHARED_SECRET || "";
  if (urls.length && secret) {
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const username = expires + ":" + String(userId);
    const credential = crypto.createHmac("sha1", secret).update(username).digest("base64");
    const safeUrls = urls.filter(function (url) { return /^(turn|turns):/i.test(url) && !url.includes("@"); });
    if (safeUrls.length) servers.push({ urls: safeUrls, username: username, credential: credential, credentialType: "password" });
  }
  return servers;
}

async function authorise(req) {
  const id = parseInt(req.params.appointmentId, 10) || 0;
  const r = await query("SELECT * FROM appointments WHERE id=$1", [id]);
  const appointment = r.rows[0];
  if (!appointment) return { status: 404, message: "Appointment not found" };
  let side = null;
  if (req.user.role === "PATIENT") side = appointment.patient_id === req.user.patient_id ? "guest" : null;
  else if (req.user.role === "SPECIALIST") side = appointment.specialist_id === req.user.id ? "host" : null;
  else if (req.user.role === "MEDICAL_OFFICER" && await canAccessPatient(req.user, appointment.patient_id)) side = "host";
  if (!side) return { status: 403, message: "You are not a participant of this consultation" };
  if (appointment.mode !== "VIDEO") return { status: 400, code: "NOT_VIDEO", message: "This appointment is not a video consultation" };
  if (!["CONFIRMED", "RESCHEDULED"].includes(appointment.status)) {
    return { status: 400, code: "NOT_CONFIRMED", message: "The video consultation is available only for confirmed appointments" };
  }
  const missing = await missingConsents(appointment.patient_id, ["TELEMEDICINE"]);
  if (missing.length) return { status: 400, code: "CONSENT_MISSING", missing: missing, message: "Consent is missing for: TELEMEDICINE" };
  return { appointment: appointment, side: side };
}

function fail(res, result) {
  return res.status(result.status).json({ code: result.code, missing: result.missing, message: result.message });
}

function room(sessionId) {
  const now = Date.now();
  rooms.forEach(function (value, key) { if (now - value.touched > ROOM_TTL_MS) rooms.delete(key); });
  if (!rooms.has(sessionId)) rooms.set(sessionId, { seq: 0, messages: [], touched: now });
  const current = rooms.get(sessionId);
  current.touched = now;
  return current;
}

function issueMeetingToken(req, authorization, session) {
  const payload = {
    purpose: "VIDEO_MEETING",
    video_session_id: session.id,
    appointment_id: session.appointment_id,
    participant_id: req.user.id,
    role: req.user.role,
    side: authorization.side,
  };
  const sessionExpires = Math.floor(new Date(session.expires_at).getTime() / 1000);
  const tokenTtl = Math.min(boundedInt("VIDEO_MEETING_TOKEN_SECONDS", 600, 60, 900), sessionExpires - Math.floor(Date.now() / 1000));
  if (tokenTtl <= 0) return null;
  return { token: signToken(payload, tokenTtl + "s"), expires_at: new Date(Date.now() + tokenTtl * 1000).toISOString() };
}

async function createSession(req, res, next) {
  const client = await pool.connect();
  try {
    const authorized = await authorise(req);
    if (!authorized.appointment) return fail(res, authorized);
    const jitsi = jitsiSettings();
    if (!jitsi.configured) {
      return res.status(503).json({
        code: "JITSI_NOT_CONFIGURED",
        message: "Jitsi domain or server-side JaaS credentials are not configured",
      });
    }
    await client.query("BEGIN");
    await client.query("SELECT id FROM appointments WHERE id=$1 FOR UPDATE", [authorized.appointment.id]);
    let active = await client.query(
      `SELECT id,appointment_id,expires_at,jitsi_room_name FROM video_sessions
       WHERE appointment_id=$1 AND ended_at IS NULL AND expires_at>NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [authorized.appointment.id]);
    let session = active.rows[0];
    if (!session) {
      const minutes = boundedInt("VIDEO_SESSION_TTL_MINUTES", 45, 5, 60);
      const created = await client.query(
        `INSERT INTO video_sessions
           (appointment_id,jitsi_room_name,created_by_user_id,created_by_patient_account_id,expires_at)
         VALUES ($1,$2,$3,$4,NOW()+make_interval(mins=>$5))
         RETURNING id,appointment_id,expires_at,jitsi_room_name`,
        [authorized.appointment.id, "ad-" + crypto.randomBytes(24).toString("hex"),
          req.user.role === "PATIENT" ? null : req.user.id,
          req.user.role === "PATIENT" ? req.user.id : null, minutes]);
      session = created.rows[0];
      await auditInTransaction(client, req, "VIDEO_SESSION_CREATED", "video_sessions", session.id, { appointment_id: authorized.appointment.id });
    }
    if (!session.jitsi_room_name) {
      const updated = await client.query(
        "UPDATE video_sessions SET jitsi_room_name=$1 WHERE id=$2 AND jitsi_room_name IS NULL RETURNING jitsi_room_name",
        ["ad-" + crypto.randomBytes(24).toString("hex"), session.id]);
      if (updated.rows[0]) session.jitsi_room_name = updated.rows[0].jitsi_room_name;
      else {
        const current = await client.query("SELECT jitsi_room_name FROM video_sessions WHERE id=$1", [session.id]);
        session.jitsi_room_name = current.rows[0].jitsi_room_name;
      }
    }
    const roomName = jitsi.jaasEnabled
      ? jitsi.appId + "/" + session.jitsi_room_name
      : session.jitsi_room_name;
    const jaasMeetingToken = jaasToken(req, jitsi, session.jitsi_room_name, session);
    const issued = issueMeetingToken(req, authorized, session);
    if (!issued) {
      await client.query("ROLLBACK");
      return res.status(410).json({ code: "VIDEO_SESSION_EXPIRED", message: "This video session has expired" });
    }
    await client.query("COMMIT");
    res.setHeader("Cache-Control", "no-store");
    res.json({
      room: String(session.id),
      room_name: roomName,
      domain: jitsi.domain,
      jitsi_provider: jitsi.jaasEnabled ? "jaas" : jitsi.publicInstance ? "meet.jit.si" : "self-hosted",
      public_instance: jitsi.publicInstance,
      jitsi_jwt: jaasMeetingToken,
      side: authorized.side,
      session_expires_at: session.expires_at,
      meeting_token: issued.token,
      token_expires_at: issued.expires_at,
      ice_servers: iceServers(req.user.id),
      turn_configured: !!(String(process.env.VIDEO_TURN_URLS || "").trim() && process.env.VIDEO_TURN_SHARED_SECRET),
    });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
    next(err);
  } finally { client.release(); }
}

async function validateMeeting(req, res) {
  const header = String(req.headers["x-video-meeting-token"] || "");
  let claims;
  try { claims = verifyToken(header); } catch (err) { claims = null; }
  if (!claims || claims.purpose !== "VIDEO_MEETING" ||
      claims.appointment_id !== (parseInt(req.params.appointmentId, 10) || 0) ||
      claims.participant_id !== req.user.id || claims.role !== req.user.role) {
    res.status(401).json({ code: "VIDEO_TOKEN_INVALID", message: "Video session authorization is invalid or expired" });
    return null;
  }
  const sessionResult = await query(
    `SELECT id,appointment_id,expires_at,ended_at FROM video_sessions
     WHERE id=$1 AND appointment_id=$2 AND expires_at>NOW() AND ended_at IS NULL`,
    [claims.video_session_id, claims.appointment_id]);
  const session = sessionResult.rows[0];
  if (!session) {
    res.status(410).json({ code: "VIDEO_SESSION_EXPIRED", message: "This video session has expired or ended" });
    return null;
  }
  const authorized = await authorise(req);
  if (!authorized.appointment) {
    fail(res, authorized);
    return null;
  }
  if (authorized.side !== claims.side) {
    res.status(403).json({ code: "VIDEO_PARTICIPANT_MISMATCH", message: "Video session participant does not match" });
    return null;
  }
  return { session: session, side: authorized.side, claims: claims };
}

// Legacy access endpoint now issues the same short-lived, appointment-bound meeting token.
async function access(req, res, next) { return createSession(req, res, next); }

function validSignal(type, payload) {
  if (type === "join" || type === "leave") return payload == null;
  if (!payload || typeof payload !== "object") return false;
  if (type === "offer" || type === "answer") {
    return payload.type === type && typeof payload.sdp === "string" && payload.sdp.length <= 16000 && payload.sdp.startsWith("v=0");
  }
  return typeof payload.candidate === "string" && payload.candidate.length <= 4096 &&
    (payload.sdpMid == null || typeof payload.sdpMid === "string") &&
    (payload.sdpMLineIndex == null || Number.isInteger(payload.sdpMLineIndex));
}

async function markParticipant(client, req, validated, joining) {
  const { session, side } = validated;
  if (joining) {
    const result = await client.query(
      `INSERT INTO video_session_participants (session_id,side,user_id,patient_account_id)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (session_id,side) DO UPDATE SET
         user_id=EXCLUDED.user_id,patient_account_id=EXCLUDED.patient_account_id,
         joined_at=NOW(),left_at=NULL
       WHERE video_session_participants.left_at IS NOT NULL
          OR (video_session_participants.user_id IS NOT DISTINCT FROM EXCLUDED.user_id
              AND video_session_participants.patient_account_id IS NOT DISTINCT FROM EXCLUDED.patient_account_id)
       RETURNING side`,
      [session.id, side, side === "host" ? req.user.id : null, side === "guest" ? req.user.id : null]);
    if (!result.rows[0]) return false;
  } else {
    await client.query(
      `UPDATE video_session_participants SET left_at=NOW()
       WHERE session_id=$1 AND side=$2 AND left_at IS NULL
         AND user_id IS NOT DISTINCT FROM $3 AND patient_account_id IS NOT DISTINCT FROM $4`,
      [session.id, side, side === "host" ? req.user.id : null, side === "guest" ? req.user.id : null]);
  }
  return true;
}

async function postSignal(req, res, next) {
  try {
    const validated = await validateMeeting(req, res);
    if (!validated) return;
    const type = req.body && req.body.type;
    const payload = req.body && req.body.payload;
    if (!SIGNAL_TYPES.includes(type) || !validSignal(type, payload)) {
      return res.status(400).json({ code: "INVALID_SIGNAL", message: "Invalid WebRTC signalling event" });
    }
    if (type === "join") {
      if (!await recordParticipantEvent(req, validated, true)) {
        return res.status(409).json({ code: "VIDEO_SIDE_IN_USE", message: "Another participant is already active on this side of the consultation" });
      }
    } else if (type === "leave") {
      await recordParticipantEvent(req, validated, false);
    } else {
      const joined = await query(
        `SELECT 1 FROM video_session_participants
         WHERE session_id=$1 AND side=$2 AND left_at IS NULL
           AND user_id IS NOT DISTINCT FROM $3 AND patient_account_id IS NOT DISTINCT FROM $4`,
        [validated.session.id, validated.side, validated.side === "host" ? req.user.id : null, validated.side === "guest" ? req.user.id : null]);
      if (!joined.rows[0]) return res.status(409).json({ code: "VIDEO_NOT_JOINED", message: "Join the appointment session before sending WebRTC signalling" });
    }
    const current = room(validated.session.id);
    current.seq += 1;
    current.messages.push({ id: current.seq, from: validated.side, type: type, payload: payload || null, at: Date.now() });
    if (current.messages.length > 300) current.messages.splice(0, current.messages.length - 300);
    res.status(201).json({ id: current.seq });
  } catch (err) { next(err); }
}

async function recordParticipantEvent(req, validated, joining) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const changed = await markParticipant(client, req, validated, joining);
    if (!changed) {
      await client.query("ROLLBACK");
      return false;
    }
    await auditInTransaction(client, req, joining ? "VIDEO_JOIN" : "VIDEO_LEAVE", "video_sessions",
      validated.session.id, { side: validated.side });
    await client.query("COMMIT");
    return true;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
    throw err;
  } finally { client.release(); }
}

async function getSignals(req, res, next) {
  try {
    const validated = await validateMeeting(req, res);
    if (!validated) return;
    const after = Number(req.query.after || 0);
    if (!Number.isSafeInteger(after) || after < 0) return res.status(400).json({ code: "INVALID_SIGNAL_CURSOR", message: "Invalid signalling cursor" });
    const joined = await query(
      `SELECT 1 FROM video_session_participants
       WHERE session_id=$1 AND side=$2 AND left_at IS NULL
         AND user_id IS NOT DISTINCT FROM $3 AND patient_account_id IS NOT DISTINCT FROM $4`,
      [validated.session.id, validated.side, validated.side === "host" ? req.user.id : null, validated.side === "guest" ? req.user.id : null]);
    if (!joined.rows[0]) return res.status(409).json({ code: "VIDEO_NOT_JOINED", message: "Join the appointment session before receiving WebRTC signalling" });
    const current = room(validated.session.id);
    res.setHeader("Cache-Control", "no-store");
    res.json(current.messages.filter(function (message) { return message.id > after && message.from !== validated.side; }));
  } catch (err) { next(err); }
}

async function endSession(req, res, next) {
  try {
    const validated = await validateMeeting(req, res);
    if (!validated) return;
    if (validated.side !== "host") {
      return res.status(403).json({ code: "VIDEO_HOST_REQUIRED", message: "Only the assigned clinician can end the video session" });
    }
    const client = await pool.connect();
    let didEnd = false;
    try {
      await client.query("BEGIN");
      const ended = await client.query(
        "UPDATE video_sessions SET ended_at=NOW() WHERE id=$1 AND ended_at IS NULL RETURNING id",
        [validated.session.id]);
      didEnd = !!ended.rows[0];
      if (didEnd) {
        await client.query("UPDATE video_session_participants SET left_at=COALESCE(left_at,NOW()) WHERE session_id=$1", [validated.session.id]);
        await auditInTransaction(client, req, "VIDEO_SESSION_TERMINATED", "video_sessions", validated.session.id, { side: validated.side });
      }
      await client.query("COMMIT");
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
      throw err;
    } finally { client.release(); }
    if (didEnd) {
      rooms.delete(validated.session.id);
    }
    res.json({ ended: true });
  } catch (err) { next(err); }
}

module.exports = { access, createSession, postSignal, getSignals, endSession, jitsiSettings, jaasToken };
