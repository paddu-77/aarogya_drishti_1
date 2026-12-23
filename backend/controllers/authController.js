const bcrypt = require("bcrypt");
const crypto = require("crypto");
const QRCode = require("qrcode");
const { pool, query } = require("../config/db");
const { logAudit, logPatientAudit, auditReq, auditInTransaction } = require("../utils/audit");
const { signToken, verifyToken, revokeToken, isRevoked } = require("../utils/tokens");
const { encrypt, decrypt } = require("../utils/secureStore");
const totp = require("../utils/totp");

const WINDOW_MIN = Number(process.env.LOGIN_WINDOW_MINUTES || 15);
const MAX_FAILS_PER_ACCOUNT = Number(process.env.LOGIN_MAX_FAILS_PER_ACCOUNT || 5);
const MAX_FAILS_PER_IP = Number(process.env.LOGIN_MAX_FAILS_PER_IP || 30);
const MFA_PURPOSE = "STAFF_MFA";
// Roles that are asked to enrol in MFA (enrolment is optional where an authenticator app is not available)
const MFA_RECOMMENDED = String(process.env.MFA_RECOMMENDED_ROLES || "DISTRICT_ADMIN,MEDICAL_OFFICER,SPECIALIST").split(",").map(function (r) { return r.trim().toUpperCase(); }).filter(Boolean);
const MFA_REQUIRED = String(process.env.MFA_REQUIRED_ROLES || "").split(",").map(function (r) { return r.trim().toUpperCase(); }).filter(Boolean);

function ipOf(req) { return String(req.ip || "").slice(0, 64); }
function recoveryHash(userId, code) {
  const key = process.env.OTP_HASH_SECRET || process.env.JWT_SECRET;
  return crypto.createHmac("sha256", key).update(userId + ":" + String(code).replace(/[^a-z0-9]/gi, "").toUpperCase()).digest("hex");
}

async function reauthenticate(userId, password) {
  if (typeof password !== "string" || !password) return false;
  const r = await query("SELECT password_hash, is_active FROM users WHERE id=$1", [userId]);
  return !!(r.rows[0] && r.rows[0].is_active && await bcrypt.compare(password, r.rows[0].password_hash));
}

function newRecoveryCodes() {
  return Array.from({ length: 10 }, function () {
    const raw = crypto.randomBytes(9).toString("hex").toUpperCase();
    return raw.match(/.{1,6}/g).join("-");
  });
}

async function saveRecoveryCodes(client, userId, codes) {
  await client.query("UPDATE user_mfa_recovery_codes SET used_at=COALESCE(used_at,NOW()) WHERE user_id=$1", [userId]);
  for (const code of codes) {
    await client.query("INSERT INTO user_mfa_recovery_codes (user_id,code_hash) VALUES ($1,$2)", [userId, recoveryHash(userId, code)]);
  }
}

async function failuresIn(column, value) {
  const r = await query("SELECT COUNT(*)::int AS c FROM login_attempts WHERE " + column + "=$1 AND NOT success AND created_at > NOW() - make_interval(mins => $2)", [value, WINDOW_MIN]);
  return r.rows[0].c;
}
async function recordAttempt(identifier, req, success) {
  await query("INSERT INTO login_attempts (identifier, ip, success) VALUES ($1,$2,$3)", [identifier, ipOf(req), success]);
}

function sessionFor(user) {
  const payload = { id: user.id, role: user.role, name: user.full_name, phc: user.phc, typ: "staff", mfa_verified: !!user.mfa_enabled };
  return { token: signToken(payload, "8h"), user: Object.assign({ mfa_enabled: user.mfa_enabled, mfa_recommended: MFA_RECOMMENDED.includes(user.role) }, payload) };
}

// POST /api/auth/register  -> public sign-up for a Health Worker only. Other roles are created by a District Administrator.
async function register(req, res, next) {
  try {
    const name = String(req.body.full_name || "").trim();
    const email = String(req.body.email || "").toLowerCase().trim();
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const phc = String(req.body.phc || "").trim();
    if (!name || name.length > 120) return res.status(400).json({ code: "INVALID_NAME", message: "Enter your full name" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ code: "INVALID_EMAIL", message: "Enter a valid email address" });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ code: "WEAK_PASSWORD", message: "Password must be at least 8 characters" });
    if (!phc || phc.length > 120) return res.status(400).json({ code: "PHC_REQUIRED", message: "Enter the PHC you work at" });
    const recent = await query(
      "SELECT COUNT(*)::int AS c FROM login_attempts WHERE identifier='register' AND ip=$1 AND created_at > NOW() - INTERVAL '1 hour'",
      [ipOf(req)]);
    if (recent.rows[0].c >= 8) return res.status(429).json({ code: "REGISTER_LIMIT", message: "Too many registration attempts. Try again after one hour" });
    await recordAttempt("register", req, false);
    const hash = await bcrypt.hash(password, 10);
    const created = await query(
      "INSERT INTO users (full_name, email, password_hash, role, phc, is_active) VALUES ($1,$2,$3,'HEALTH_WORKER',$4,TRUE) RETURNING id, full_name, email, role, phc",
      [name, email, hash, phc]);
    await logAudit(created.rows[0].id, "CREATE", "users", created.rows[0].id, { role: "HEALTH_WORKER", source: "self_register" });
    res.status(201).json({ message: "Account created", user: created.rows[0] });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ code: "EMAIL_IN_USE", message: "An account with this email already exists" });
    next(err);
  }
}

// POST /api/auth/login  (healthcare staff only; patients use /api/patient-auth)
async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ code: "CREDENTIALS_REQUIRED", message: "Email and password are required" });
    const identifier = String(email).toLowerCase().trim().slice(0, 200);
    if ((await failuresIn("identifier", identifier)) >= MAX_FAILS_PER_ACCOUNT || (await failuresIn("ip", ipOf(req))) >= MAX_FAILS_PER_IP) {
      return res.status(429).json({ code: "LOGIN_LOCKED", message: "Too many failed attempts. Try again in " + WINDOW_MIN + " minutes" });
    }
    const result = await query("SELECT * FROM users WHERE email = $1", [identifier]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(String(password), user.password_hash))) {
      await recordAttempt(identifier, req, false);
      return res.status(401).json({ code: "INVALID_CREDENTIALS", message: "Invalid email or password" });
    }
    if (!user.is_active) return res.status(403).json({ code: "ACCOUNT_DISABLED", message: "Account is deactivated" });
    if (MFA_REQUIRED.includes(user.role) && !user.mfa_enabled) {
      await recordAttempt(identifier, req, false);
      return res.status(403).json({ code: "MFA_ENROLLMENT_REQUIRED", message: "Multi-factor authentication must be enrolled before signing in" });
    }
    if (user.mfa_enabled) {
      // Password is correct; a second factor is still required. This short token is not an API session.
      const mfaToken = signToken({ purpose: MFA_PURPOSE, uid: user.id }, "5m");
      return res.json({ mfa_required: true, mfa_token: mfaToken });
    }
    await recordAttempt(identifier, req, true);
    await query("UPDATE users SET last_login_at=NOW() WHERE id=$1", [user.id]);
    await logAudit(user.id, "LOGIN", "users", user.id);
    res.json(sessionFor(user));
  } catch (err) { next(err); }
}

// POST /api/auth/mfa/verify { mfa_token, code }
async function verifyMfa(req, res, next) {
  try {
    let claim;
    try { claim = verifyToken(String(req.body.mfa_token || "")); } catch (e) { claim = null; }
    if (!claim || claim.purpose !== MFA_PURPOSE || (await isRevoked(claim.jti))) {
      return res.status(401).json({ code: "MFA_EXPIRED", message: "Your sign-in has expired. Please enter your password again" });
    }
    const identifier = "mfa:" + claim.uid;
    if ((await failuresIn("identifier", identifier)) >= MAX_FAILS_PER_ACCOUNT) {
      return res.status(429).json({ code: "LOGIN_LOCKED", message: "Too many failed attempts. Try again in " + WINDOW_MIN + " minutes" });
    }
    const r = await query("SELECT * FROM users WHERE id=$1", [claim.uid]);
    const user = r.rows[0];
    if (!user || !user.is_active || !user.mfa_enabled) return res.status(401).json({ code: "MFA_EXPIRED", message: "Your sign-in has expired. Please enter your password again" });
    const usedRecoveryCode = typeof req.body.recovery_code === "string" && req.body.recovery_code.length > 0;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let factorValid = false;
      if (usedRecoveryCode) {
        const consumed = await client.query(
          `UPDATE user_mfa_recovery_codes SET used_at=NOW()
           WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id`,
          [user.id, recoveryHash(user.id, req.body.recovery_code)]);
        factorValid = !!consumed.rows[0];
      } else {
        factorValid = totp.verify(decrypt(user.mfa_secret_enc), req.body.code);
      }
      if (!factorValid) {
        await client.query("ROLLBACK");
        await recordAttempt(identifier, req, false);
        return res.status(401).json({ code: "MFA_INVALID", message: "Incorrect authentication code" });
      }
      const consumedChallenge = await client.query(
        `INSERT INTO revoked_tokens (jti,expires_at) VALUES ($1,TO_TIMESTAMP($2))
         ON CONFLICT (jti) DO NOTHING RETURNING jti`,
        [claim.jti, claim.exp]);
      if (!consumedChallenge.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(401).json({ code: "MFA_EXPIRED", message: "This sign-in challenge has already been used" });
      }
      await client.query("INSERT INTO login_attempts (identifier,ip,success) VALUES ($1,$2,TRUE)", [identifier, ipOf(req)]);
      await client.query("UPDATE users SET last_login_at=NOW() WHERE id=$1", [user.id]);
      await client.query(
        `INSERT INTO audit_events (user_id,action,entity,entity_id,details,ip)
         VALUES ($1,$2,'users',$1,$3,$4)`,
        [user.id, usedRecoveryCode ? "LOGIN_MFA_RECOVERY" : "LOGIN",
          JSON.stringify({ mfa: true, recovery_code_used: usedRecoveryCode }), ipOf(req)]);
      await client.query("COMMIT");
      res.json(sessionFor(user));
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

// POST /api/auth/mfa/setup -> new secret (shown once) for an authenticator app; not active until confirmed
async function setupMfa(req, res, next) {
  try {
    if (req.user.role === "PATIENT") return res.status(403).json({ message: "You do not have permission for this action" });
    if (!await reauthenticate(req.user.id, req.body.password)) return res.status(401).json({ code: "REAUTHENTICATION_FAILED", message: "Enter your current password to continue" });
    const secret = totp.newSecret();
    await query("UPDATE users SET mfa_pending_secret_enc=$1, mfa_pending_expires_at=NOW()+INTERVAL '10 minutes', updated_at=NOW() WHERE id=$2", [encrypt(secret), req.user.id]);
    await auditReq(req, "MFA_ENROLLMENT_STARTED", "users", req.user.id);
    const r = await query("SELECT email FROM users WHERE id=$1", [req.user.id]);
    const label = encodeURIComponent("Aarogya Drishti:" + r.rows[0].email);
    const otpauthUrl = "otpauth://totp/" + label + "?secret=" + secret + "&issuer=Aarogya%20Drishti&digits=6&period=30";
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { errorCorrectionLevel: "M", margin: 2, width: 220 });
    res.setHeader("Cache-Control", "no-store");
    res.json({ secret: secret, otpauth_url: otpauthUrl, qr_data_url: qrDataUrl });
  } catch (err) { next(err); }
}

// POST /api/auth/mfa/enable { code }
async function enableMfa(req, res, next) {
  const client = await pool.connect();
  try {
    if (req.user.role === "PATIENT") return res.status(403).json({ message: "You do not have permission for this action" });
    if (!await reauthenticate(req.user.id, req.body.password)) return res.status(401).json({ code: "REAUTHENTICATION_FAILED", message: "Enter your current password to continue" });
    await client.query("BEGIN");
    const r = await client.query("SELECT mfa_pending_secret_enc,mfa_pending_expires_at FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    const pending = r.rows[0] && r.rows[0].mfa_pending_secret_enc;
    if (!pending || !r.rows[0].mfa_pending_expires_at || new Date(r.rows[0].mfa_pending_expires_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      return res.status(400).json({ code: "MFA_NOT_STARTED", message: "MFA setup is missing or expired. Start setup again" });
    }
    const secret = decrypt(pending);
    if (!totp.verify(secret, req.body.code)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ code: "MFA_INVALID", message: "Incorrect authentication code" });
    }
    await client.query("UPDATE users SET mfa_enabled=TRUE, mfa_secret_enc=$1, mfa_pending_secret_enc=NULL, mfa_pending_expires_at=NULL, updated_at=NOW() WHERE id=$2", [encrypt(secret), req.user.id]);
    const recoveryCodes = newRecoveryCodes();
    await saveRecoveryCodes(client, req.user.id, recoveryCodes);
    await auditInTransaction(client, req, "MFA_ENABLED", "users", req.user.id);
    await client.query("COMMIT");
    res.setHeader("Cache-Control", "no-store");
    res.json({ mfa_enabled: true, recovery_codes: recoveryCodes });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
    next(err);
  } finally { client.release(); }
}

// POST /api/auth/mfa/disable { code }
async function disableMfa(req, res, next) {
  const client = await pool.connect();
  try {
    if (req.user.role === "PATIENT") return res.status(403).json({ message: "You do not have permission for this action" });
    if (!await reauthenticate(req.user.id, req.body.password)) return res.status(401).json({ code: "REAUTHENTICATION_FAILED", message: "Enter your current password to continue" });
    await client.query("BEGIN");
    const r = await client.query("SELECT mfa_enabled,mfa_secret_enc FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    if (!r.rows[0] || !r.rows[0].mfa_enabled) {
      await client.query("ROLLBACK");
      return res.json({ mfa_enabled: false });
    }
    if (!totp.verify(decrypt(r.rows[0].mfa_secret_enc), req.body.code)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ code: "MFA_INVALID", message: "Incorrect authentication code" });
    }
    await client.query("UPDATE users SET mfa_enabled=FALSE, mfa_secret_enc=NULL,mfa_pending_secret_enc=NULL,mfa_pending_expires_at=NULL,updated_at=NOW() WHERE id=$1", [req.user.id]);
    await client.query("UPDATE user_mfa_recovery_codes SET used_at=COALESCE(used_at,NOW()) WHERE user_id=$1", [req.user.id]);
    await auditInTransaction(client, req, "MFA_DISABLED", "users", req.user.id);
    await client.query("COMMIT");
    res.json({ mfa_enabled: false });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
    next(err);
  } finally { client.release(); }
}

async function regenerateRecoveryCodes(req, res, next) {
  const client = await pool.connect();
  try {
    if (req.user.role === "PATIENT") return res.status(403).json({ message: "You do not have permission for this action" });
    if (!await reauthenticate(req.user.id, req.body.password)) return res.status(401).json({ code: "REAUTHENTICATION_FAILED", message: "Enter your current password to continue" });
    await client.query("BEGIN");
    const r = await client.query("SELECT mfa_enabled,mfa_secret_enc FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    if (!r.rows[0] || !r.rows[0].mfa_enabled) {
      await client.query("ROLLBACK");
      return res.status(400).json({ code: "MFA_NOT_ENABLED", message: "Enable multi-factor authentication first" });
    }
    if (!totp.verify(decrypt(r.rows[0].mfa_secret_enc), req.body.code)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ code: "MFA_INVALID", message: "Incorrect authentication code" });
    }
    const codes = newRecoveryCodes();
    await saveRecoveryCodes(client, req.user.id, codes);
    await auditInTransaction(client, req, "MFA_RECOVERY_CODES_REGENERATED", "users", req.user.id);
    await client.query("COMMIT");
    res.setHeader("Cache-Control", "no-store");
    res.json({ recovery_codes: codes });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { err.rollbackError = rollbackError; }
    next(err);
  } finally { client.release(); }
}

function publicUser(u) {
  const out = { id: u.id, role: u.role, name: u.name, typ: u.typ };
  if (u.role === "PATIENT") { out.patient_id = u.patient_id; out.patient_code = u.patient_code; }
  else out.phc = u.phc;
  return out;
}

// GET /api/auth/me
async function me(req, res, next) {
  try {
    const out = publicUser(req.user);
    if (req.user.role !== "PATIENT") {
      const r = await query("SELECT mfa_enabled FROM users WHERE id=$1", [req.user.id]);
      out.mfa_enabled = r.rows[0].mfa_enabled;
      out.mfa_recommended = MFA_RECOMMENDED.includes(req.user.role);
      out.mfa_required = MFA_REQUIRED.includes(req.user.role);
    }
    res.json({ user: out });
  } catch (err) { next(err); }
}

// POST /api/auth/logout  -> the token is revoked server-side, not just forgotten by the browser
async function logout(req, res, next) {
  try {
    await revokeToken(req.user);
    if (req.user.role === "PATIENT") await logPatientAudit(req.user.id, "PATIENT_LOGOUT", "patients", req.user.patient_id);
    else await logAudit(req.user.id, "LOGOUT", "users", req.user.id);
    res.json({ message: "Logged out" });
  } catch (err) { next(err); }
}
module.exports = { register, login, verifyMfa, setupMfa, enableMfa, disableMfa, regenerateRecoveryCodes, me, logout };
