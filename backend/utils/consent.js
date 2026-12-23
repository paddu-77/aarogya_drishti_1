// Consent per purpose. The newest row for a purpose decides (a later refusal/withdrawal overrides an earlier consent).
// Rows are never updated (append-only trigger), so the full history is preserved.
const { query } = require("../config/db");

const PURPOSES = ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"];
const CURRENT_VERSION = "AD-CONSENT-2026.1";
// Consent recorded before purposes existed covered "oral screening and photographs"
const LEGACY_COVERS = ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY"];

async function consentStatus(patientId) {
  const r = await query(
    `SELECT DISTINCT ON (purpose) purpose, consent_given, created_at, consent_version FROM consents
     WHERE patient_id=$1 ORDER BY purpose, created_at DESC, id DESC`, [patientId]);
  const status = {};
  PURPOSES.forEach(function (p) { status[p] = false; });
  const legacy = r.rows.find(function (x) { return x.purpose === "LEGACY_SCREENING_AND_IMAGING"; });
  if (legacy && legacy.consent_given) LEGACY_COVERS.forEach(function (p) { status[p] = true; });
  r.rows.forEach(function (x) { if (PURPOSES.includes(x.purpose)) status[x.purpose] = x.consent_given; });
  return status;
}

async function missingConsents(patientId, required) {
  const status = await consentStatus(patientId);
  return required.filter(function (p) { return !status[p]; });
}

function missingResponse(res, missing) {
  return res.status(400).json({ code: "CONSENT_MISSING", missing: missing, message: "Consent is missing for: " + missing.join(", ") });
}

module.exports = { PURPOSES, CURRENT_VERSION, consentStatus, missingConsents, missingResponse };
