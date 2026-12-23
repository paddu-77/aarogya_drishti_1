// JWT authentication + role authorization
const { query } = require("../config/db");
const { verifyToken } = require("../utils/tokens");
const MFA_REQUIRED_ROLES = String(process.env.MFA_REQUIRED_ROLES || "").split(",").map(function (role) { return role.trim().toUpperCase(); }).filter(Boolean);

// Checks the token signature, then confirms against PostgreSQL that the token was not logged out
// and the account is still active (and, for staff, still has the role in the token).
async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  // Only the Authorization header is accepted. <img> tags use short-lived signed URLs (/api/files), never the login token.
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: "Please log in" });
  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    return res.status(401).json({ message: "Session expired. Please log in again" });
  }
  // Short-lived helper tokens (e.g. patient profile selection) are not API sessions
  if (payload.purpose || !payload.role || !payload.id) return res.status(401).json({ message: "Invalid session. Please log in again" });
  try {
    if (payload.role === "PATIENT") {
      const r = await query(
        `SELECT a.is_active AND p.is_active AS active, a.patient_id,
           EXISTS (SELECT 1 FROM revoked_tokens WHERE jti=$2) AS revoked
         FROM patient_accounts a JOIN patients p ON p.id=a.patient_id WHERE a.id=$1`, [payload.id, payload.jti || null]);
      const row = r.rows[0];
      if (!row || row.revoked) return res.status(401).json({ message: "Session ended. Please log in again" });
      if (!row.active || row.patient_id !== payload.patient_id) return res.status(401).json({ message: "Account is deactivated" });
    } else {
      const r = await query(
        "SELECT is_active, role, phc, mfa_enabled, EXISTS (SELECT 1 FROM revoked_tokens WHERE jti=$2) AS revoked FROM users WHERE id=$1",
        [payload.id, payload.jti || null]);
      const row = r.rows[0];
      if (!row || row.revoked) return res.status(401).json({ message: "Session ended. Please log in again" });
      if (!row.is_active) return res.status(401).json({ message: "Account is deactivated" });
      if (row.role !== payload.role) return res.status(401).json({ message: "Your role has changed. Please log in again" });
      if (MFA_REQUIRED_ROLES.includes(row.role) && (!row.mfa_enabled || payload.mfa_verified !== true)) {
        return res.status(401).json({ code: "MFA_ENROLLMENT_REQUIRED", message: "Sign in again after multi-factor authentication is enabled" });
      }
      payload.phc = row.phc;
    }
  } catch (err) {
    return next(err);
  }
  req.user = payload;
  next();
}

// Usage: authorize("MEDICAL_OFFICER", "SPECIALIST")
function authorize() {
  const allowedRoles = Array.from(arguments);
  return function (req, res, next) {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: "You do not have permission for this action" });
    }
    next();
  };
}

// Roles allowed to see identifiable patient data (district admin is excluded)
const CLINICAL_ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"];
// Every staff role. Patients (role PATIENT) never pass a staff check.
const STAFF_ROLES = CLINICAL_ROLES.concat(["DISTRICT_ADMIN"]);

module.exports = { authenticate, authorize, CLINICAL_ROLES, STAFF_ROLES };
