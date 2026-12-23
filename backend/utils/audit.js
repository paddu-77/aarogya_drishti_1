// Writes rows to audit_events (append-only table). Never throws: audit must not break the main action.
// details may hold { from, to } for status changes; never put patient names, mobiles or clinical text in details.
const { query } = require("../config/db");
const logger = require("./logger");

function ipOf(req) { return req ? String(req.ip || "").slice(0, 64) : null; }

async function insert(userId, accountId, action, entity, entityId, details, ip) {
  try {
    await query(
      "INSERT INTO audit_events (user_id, patient_account_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [userId || null, accountId || null, action, entity, entityId || null, details ? JSON.stringify(details) : null, ip || null]);
  } catch (err) {
    logger.error("audit write failed", { code: err.code, action: action, entity: entity });
  }
}

function logAudit(userId, action, entity, entityId, details) { return insert(userId, null, action, entity, entityId, details, null); }
function logPatientAudit(accountId, action, entity, entityId, details) { return insert(null, accountId, action, entity, entityId, details, null); }

// Preferred form: attributes the action to whoever is logged in (staff or patient) and records the client IP
function auditReq(req, action, entity, entityId, details) {
  const u = req.user || {};
  if (u.role === "PATIENT") return insert(null, u.id, action, entity, entityId, details, ipOf(req));
  return insert(u.id, null, action, entity, entityId, details, ipOf(req));
}

function auditInTransaction(client, req, action, entity, entityId, details) {
  const u = req.user || {};
  const auditDetails = Object.assign({ role: u.role || null }, details || {});
  return client.query(
    "INSERT INTO audit_events (user_id, patient_account_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [u.role === "PATIENT" ? null : u.id || null, u.role === "PATIENT" ? u.id : null, action, entity,
      entityId || null, JSON.stringify(auditDetails), ipOf(req)]);
}

// Records who opened a patient's record (read access), e.g. auditAccess(req, patientId, "history")
function auditAccess(req, patientId, what) { return auditReq(req, "VIEW", "patients", patientId, { view: what }); }

module.exports = { logAudit, logPatientAudit, auditReq, auditInTransaction, auditAccess };
