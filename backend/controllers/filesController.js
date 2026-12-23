// Short-lived signed URLs for private files (oral images, pathology reports).
// The browser first asks GET /api/files/sign?resource=image:12 with its normal Authorization header; the API checks
// access exactly like the JSON endpoints and returns a URL valid for FILE_URL_TTL_SECONDS (default 120) bound to that user.
// The login token itself never appears in a URL.
const path = require("path");
const { query } = require("../config/db");
const { canAccessPatient } = require("../utils/access");
const { auditReq } = require("../utils/audit");
const { signResource, verifyResource } = require("../utils/secureStore");
const { CLINICAL_ROLES } = require("../middleware/auth");

const TTL = Number(process.env.FILE_URL_TTL_SECONDS || 120);

function userKey(user) { return (user.role === "PATIENT" ? "p" : "s") + user.id; }

// Resolves "image:<id>" / "report:<id>" to a file the user may read, or null
async function resolve(user, resource) {
  const m = /^(image|report):(\d+)$/.exec(String(resource || ""));
  if (!m) return null;
  const id = Number(m[2]);
  if (m[1] === "image") {
    const r = await query("SELECT patient_id, file_name FROM images WHERE id=$1", [id]);
    const row = r.rows[0];
    if (!row) return null;
    if (user.role === "PATIENT") return row.patient_id === user.patient_id ? { patientId: row.patient_id, file: row.file_name } : null;
    if (!CLINICAL_ROLES.includes(user.role) || !(await canAccessPatient(user, row.patient_id))) return null;
    return { patientId: row.patient_id, file: row.file_name };
  }
  const r = await query("SELECT patient_id, report_file, patient_released_at FROM investigations WHERE id=$1", [id]);
  const row = r.rows[0];
  if (!row || !row.report_file) return null;
  // Patients receive a report only after a clinician has reviewed it
  if (user.role === "PATIENT") return row.patient_id === user.patient_id && row.patient_released_at ? { patientId: row.patient_id, file: row.report_file } : null;
  if (!CLINICAL_ROLES.includes(user.role) || !(await canAccessPatient(user, row.patient_id))) return null;
  return { patientId: row.patient_id, file: row.report_file };
}

// GET /api/files/sign?resource=image:12  (authenticated)
async function sign(req, res, next) {
  try {
    const target = await resolve(req.user, req.query.resource);
    if (!target) return res.status(404).json({ message: "File not found" });
    const s = signResource(req.query.resource, userKey(req.user), TTL);
    const url = "/files/serve/" + encodeURIComponent(req.query.resource) + "?u=" + s.u + "&exp=" + s.exp + "&sig=" + s.sig;
    res.json({ url: url, expires_in: TTL });
  } catch (err) { next(err); }
}

// GET /api/files/serve/:resource?u=&exp=&sig=  (no Authorization header; the signature is the credential)
async function serve(req, res, next) {
  try {
    const resource = req.params.resource;
    if (!verifyResource(resource, String(req.query.u || ""), req.query.exp, req.query.sig)) {
      return res.status(403).json({ message: "This file link has expired. Please reload the page" });
    }
    const m = /^([ps])(\d+)$/.exec(String(req.query.u));
    // Re-check the account is still active and still allowed (role or access may have changed since signing)
    let user;
    if (m[1] === "p") {
      const r = await query("SELECT a.id, a.patient_id FROM patient_accounts a JOIN patients p ON p.id=a.patient_id WHERE a.id=$1 AND a.is_active AND p.is_active", [Number(m[2])]);
      if (!r.rows[0]) return res.status(403).json({ message: "Access denied" });
      user = { id: r.rows[0].id, role: "PATIENT", patient_id: r.rows[0].patient_id };
    } else {
      const r = await query("SELECT id, role, phc FROM users WHERE id=$1 AND is_active", [Number(m[2])]);
      if (!r.rows[0]) return res.status(403).json({ message: "Access denied" });
      user = r.rows[0];
    }
    const target = await resolve(user, resource);
    if (!target) return res.status(404).json({ message: "File not found" });
    req.user = user;
    auditReq(req, "VIEW", "patients", target.patientId, { view: resource });
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (/^image:\d+$/.test(resource)) res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.sendFile(path.join(__dirname, "../uploads", target.file));
  } catch (err) { next(err); }
}

module.exports = { sign, serve };
