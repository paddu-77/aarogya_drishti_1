// Patient portal login: mobile number + one-time password (OTP).
// Kept separate from staff login (/api/auth/login). Patients get role PATIENT, which no staff route accepts.
const crypto = require("crypto");
const { query } = require("../config/db");
const sms = require("../services/smsService");
const { signToken, verifyToken, revokeToken, isRevoked } = require("../utils/tokens");
const { logPatientAudit } = require("../utils/audit");

const MOBILE_RE = /^[6-9][0-9]{9}$/;
const SELECT_PURPOSE = "PATIENT_PROFILE_SELECT";

function envInt(name, fallback) {
  const v = parseInt(process.env[name], 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
function settings() {
  return {
    ttl: envInt("OTP_TTL_SECONDS", 300),
    cooldown: envInt("OTP_RESEND_COOLDOWN_SECONDS", 60),
    perMobileHour: envInt("OTP_MAX_PER_HOUR", 5),
    perIpHour: envInt("OTP_MAX_PER_IP_PER_HOUR", 30),
    maxAttempts: envInt("OTP_MAX_VERIFY_ATTEMPTS", 5),
  };
}

function hashOtp(mobile, otp) {
  return crypto.createHmac("sha256", process.env.OTP_HASH_SECRET || process.env.JWT_SECRET).update(mobile + ":" + otp).digest("hex");
}
function sameHash(a, b) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function clientIp(req) { return String(req.ip || "").slice(0, 64); }

// GET /api/patient-auth/config  -> lets the login page show whether OTP delivery is available
function getConfig(req, res) {
  const s = settings();
  res.json({
    sms_configured: sms.isConfigured(),
    dev_mode: sms.isDevMode(),
    available: sms.isConfigured() || sms.isDevMode(),
    otp_ttl_seconds: s.ttl,
    resend_cooldown_seconds: s.cooldown,
  });
}

// POST /api/patient-auth/send-otp { mobile }
// The response is the same whether or not the number is registered, so the endpoint cannot be
// used to discover who is a patient. Registration is checked only after the OTP proves phone ownership.
async function sendOtp(req, res, next) {
  try {
    const mobile = String(req.body.mobile || "").trim();
    if (!MOBILE_RE.test(mobile)) return res.status(400).json({ code: "INVALID_MOBILE", message: "Enter a valid 10-digit mobile number starting with 6-9" });
    const devMode = sms.isDevMode();
    if (!devMode && !sms.isConfigured()) {
      return res.status(503).json({ code: "SMS_NOT_CONFIGURED", message: "OTP login is not available because no SMS provider is configured" });
    }
    const s = settings();
    const usage = await query(
      `SELECT (SELECT EXTRACT(EPOCH FROM (NOW() - MAX(created_at)))::int FROM patient_otp_requests WHERE mobile=$1) AS since_last,
              (SELECT COUNT(*)::int FROM patient_otp_requests WHERE mobile=$1 AND created_at > NOW() - INTERVAL '1 hour') AS mobile_hour,
              (SELECT COUNT(*)::int FROM patient_otp_requests WHERE request_ip=$2 AND created_at > NOW() - INTERVAL '1 hour') AS ip_hour`,
      [mobile, clientIp(req)]);
    const u = usage.rows[0];
    if (u.since_last !== null && u.since_last < s.cooldown) {
      const wait = s.cooldown - u.since_last;
      return res.status(429).json({ code: "OTP_COOLDOWN", retry_after: wait, message: "Please wait " + wait + " seconds before requesting a new OTP" });
    }
    if (u.mobile_hour >= s.perMobileHour || u.ip_hour >= s.perIpHour) {
      return res.status(429).json({ code: "OTP_LIMIT", message: "Too many OTP requests. Please try again after one hour" });
    }

    const otp = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    // Only the newest OTP for a number can be used
    await query("UPDATE patient_otp_requests SET consumed_at=NOW(), updated_at=NOW() WHERE mobile=$1 AND consumed_at IS NULL", [mobile]);
    const ins = await query(
      `INSERT INTO patient_otp_requests (mobile, otp_hash, expires_at, request_ip, provider, delivery_status)
       VALUES ($1, $2, NOW() + make_interval(secs => $3), $4, $5, $6) RETURNING id`,
      [mobile, hashOtp(mobile, otp), s.ttl, clientIp(req), devMode ? "development" : sms.providerName(), devMode ? "DEV_MODE" : "PENDING"]);
    const requestId = ins.rows[0].id;

    const out = { message: "OTP sent", expires_in: s.ttl, resend_after: s.cooldown, dev_mode: devMode };
    if (devMode) {
      out.dev_otp = otp;
      out.dev_notice = "DEVELOPMENT MODE: no SMS was sent. This test OTP is shown only because PATIENT_OTP_DEV_MODE=true.";
    } else {
      const sent = await sms.sendOtp(mobile, otp, Math.round(s.ttl / 60));
      await query("UPDATE patient_otp_requests SET delivery_status=$1, updated_at=NOW() WHERE id=$2", [sent.ok ? "SENT" : "FAILED", requestId]);
      if (!sent.ok) return res.status(502).json({ code: "SMS_FAILED", message: "Could not send the OTP SMS. Please try again later" });
    }
    res.json(out);
  } catch (err) { next(err); }
}

async function startSession(res, patient, mobile) {
  const acc = await query(
    `INSERT INTO patient_accounts (patient_id, mobile) VALUES ($1, $2)
     ON CONFLICT (patient_id) DO UPDATE SET mobile=EXCLUDED.mobile, updated_at=NOW() RETURNING *`, [patient.id, mobile]);
  const account = acc.rows[0];
  if (!account.is_active) return res.status(403).json({ code: "ACCOUNT_DISABLED", message: "Account is deactivated" });
  await query("UPDATE patient_accounts SET last_login_at=NOW() WHERE id=$1", [account.id]);
  const payload = { id: account.id, role: "PATIENT", typ: "patient", patient_id: patient.id, patient_code: patient.patient_code, name: patient.full_name };
  const token = signToken(payload, process.env.PATIENT_SESSION_EXPIRES || "4h");
  await logPatientAudit(account.id, "PATIENT_LOGIN", "patients", patient.id);
  return res.json({ token: token, user: payload, preferred_language: account.preferred_language });
}

// POST /api/patient-auth/verify-otp { mobile, otp }
async function verifyOtp(req, res, next) {
  try {
    const mobile = String(req.body.mobile || "").trim();
    const otp = String(req.body.otp || "").trim();
    if (!MOBILE_RE.test(mobile)) return res.status(400).json({ code: "INVALID_MOBILE", message: "Enter a valid 10-digit mobile number starting with 6-9" });
    if (!/^[0-9]{6}$/.test(otp)) return res.status(400).json({ code: "INVALID_OTP_FORMAT", message: "Enter the 6-digit OTP" });
    const s = settings();
    const r = await query(
      "SELECT id, otp_hash, attempts, consumed_at, expires_at < NOW() AS expired FROM patient_otp_requests WHERE mobile=$1 ORDER BY id DESC LIMIT 1",
      [mobile]);
    const row = r.rows[0];
    if (!row || row.consumed_at || row.expired) {
      return res.status(400).json({ code: "OTP_EXPIRED", message: "This OTP has expired or was not requested. Please request a new OTP" });
    }
    if (row.attempts >= s.maxAttempts) {
      return res.status(429).json({ code: "OTP_ATTEMPTS", message: "Too many incorrect attempts. Please request a new OTP" });
    }
    if (!sameHash(row.otp_hash, hashOtp(mobile, otp))) {
      const upd = await query(
        `UPDATE patient_otp_requests SET attempts=attempts+1, updated_at=NOW()
         WHERE id=$1 AND consumed_at IS NULL AND expires_at>NOW() AND attempts<$2
         RETURNING attempts`,
        [row.id, s.maxAttempts]);
      if (!upd.rows[0]) {
        return res.status(429).json({ code: "OTP_ATTEMPTS", message: "Too many incorrect attempts. Please request a new OTP" });
      }
      const left = s.maxAttempts - upd.rows[0].attempts;
      if (left <= 0) return res.status(429).json({ code: "OTP_ATTEMPTS", message: "Too many incorrect attempts. Please request a new OTP" });
      return res.status(400).json({ code: "OTP_INCORRECT", attempts_left: left, message: "Incorrect OTP. " + left + " attempt(s) left" });
    }
    // Atomically consume only an unexpired, unlocked OTP that still matches the submitted code.
    const used = await query(
      `UPDATE patient_otp_requests SET consumed_at=NOW(), updated_at=NOW()
       WHERE id=$1 AND consumed_at IS NULL AND expires_at>NOW() AND attempts<$2 AND otp_hash=$3
       RETURNING id`,
      [row.id, s.maxAttempts, hashOtp(mobile, otp)]);
    if (!used.rows[0]) return res.status(400).json({ code: "OTP_EXPIRED", message: "This OTP has already been used. Please request a new OTP" });

    const patients = await query("SELECT id, patient_code, full_name, village FROM patients WHERE mobile=$1 AND is_active ORDER BY id", [mobile]);
    if (!patients.rows.length) {
      return res.status(404).json({ code: "NOT_REGISTERED", message: "This mobile number is not linked to any patient record. Please contact your health worker or PHC" });
    }
    if (patients.rows.length === 1) return startSession(res, patients.rows[0], mobile);
    // Several family members registered with the same phone: the verified phone owner picks a profile
    const selectionToken = signToken({ purpose: SELECT_PURPOSE, mobile: mobile }, "10m");
    res.json({ requires_profile_selection: true, selection_token: selectionToken, profiles: patients.rows });
  } catch (err) { next(err); }
}

// POST /api/patient-auth/select-profile { selection_token, patient_id }
async function selectProfile(req, res, next) {
  try {
    let claim;
    try { claim = verifyToken(String(req.body.selection_token || "")); }
    catch (e) { return res.status(401).json({ code: "SELECTION_EXPIRED", message: "Your verification has expired. Please request a new OTP" }); }
    if (claim.purpose !== SELECT_PURPOSE || (await isRevoked(claim.jti))) {
      return res.status(401).json({ code: "SELECTION_EXPIRED", message: "Your verification has expired. Please request a new OTP" });
    }
    const r = await query("SELECT id, patient_code, full_name FROM patients WHERE id=$1 AND mobile=$2 AND is_active", [parseInt(req.body.patient_id, 10) || 0, claim.mobile]);
    if (!r.rows[0]) return res.status(403).json({ code: "PROFILE_NOT_LINKED", message: "This profile is not linked to your mobile number" });
    if (!await revokeToken(claim)) {
      return res.status(401).json({ code: "SELECTION_EXPIRED", message: "This profile selection has already been used. Please request a new OTP" });
    }
    return startSession(res, r.rows[0], claim.mobile);
  } catch (err) { next(err); }
}

module.exports = { getConfig, sendOtp, verifyOtp, selectProfile };
