const { pool, query } = require("../config/db");
const { requireFields } = require("../utils/validate");
const { logAudit, auditReq, auditAccess } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");
const { PURPOSES, CURRENT_VERSION, consentStatus } = require("../utils/consent");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Generates AD-<year>-<5 digit number>
async function generatePatientCode() {
  const year = new Date().getFullYear();
  const r = await query("SELECT COALESCE(MAX(SUBSTRING(patient_code FROM '[0-9]+$')::int), 0) AS n FROM patients WHERE patient_code LIKE $1", ["AD-" + year + "-%"]);
  return "AD-" + year + "-" + String(r.rows[0].n + 1).padStart(5, "0");
}

async function listPatients(req, res, next) {
  try {
    const params = [];
    let sql = "SELECT p.* FROM patients p WHERE 1=1";
    if (req.query.search) {
      params.push("%" + req.query.search + "%");
      sql += " AND (p.full_name ILIKE $1 OR p.patient_code ILIKE $1 OR p.mobile ILIKE $1)";
    }
    if (req.query.village) { params.push(req.query.village); sql += " AND p.village = $" + params.length; }
    if (req.query.active !== "all") sql += " AND p.is_active = TRUE";
    sql += scopeSql(req.user, params, "p") + " ORDER BY p.created_at DESC LIMIT 200";
    const result = await query(sql, params);
    res.json(result.rows.map(serializePatient));
  } catch (err) { next(err); }
}

async function getPatient(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.params.id))) return res.status(404).json({ message: "Patient not found" });
    const result = await query("SELECT * FROM patients WHERE id = $1", [req.params.id]);
    auditAccess(req, result.rows[0].id, "profile");
    res.json(serializePatient(result.rows[0]));
  } catch (err) { next(err); }
}

const FIELDS = ["full_name","age","date_of_birth","gender","mobile","village","habitation","gram_panchayat","mandal","phc","medical_history",
  "previous_screening_history","previous_referral_history"];
const VARCHAR_LIMITS = { full_name: 120, gender: 10, mobile: 10, village: 100, habitation: 100, gram_panchayat: 100, mandal: 100, phc: 120 };
const TEXT_FIELDS = FIELDS.filter(function (f) { return f !== "age"; });
function serializePatient(patient) {
  if (!patient) return patient;
  const date = patient.date_of_birth;
  const dateOfBirth = date instanceof Date
    ? date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0")
    : date ? String(date).slice(0, 10) : null;
  return Object.assign({}, patient, { date_of_birth: dateOfBirth });
}
function normalizePatient(body) {
  const patient = Object.assign({}, body);
  TEXT_FIELDS.forEach(function (field) {
    if (typeof patient[field] === "string") patient[field] = patient[field].trim();
  });
  if (patient.age === "") patient.age = null;
  else if (patient.age !== undefined && patient.age !== null && /^\d+$/.test(String(patient.age))) patient.age = Number(patient.age);
  return patient;
}
function validatePatient(body) {
  const error = requireFields(body, ["full_name", "gender", "mobile", "village"]);
  if (error) return error;
  for (const field of TEXT_FIELDS) {
    if (body[field] !== undefined && body[field] !== null && typeof body[field] !== "string") return "Invalid value: " + field;
  }
  if (body.gender !== "MALE" && body.gender !== "FEMALE" && body.gender !== "OTHER") return "Invalid value: gender";
  if (!/^[6-9][0-9]{9}$/.test(body.mobile)) return "Mobile number must be 10 digits starting with 6-9";
  if (body.age !== undefined && body.age !== null && (!Number.isInteger(body.age) || body.age < 0 || body.age > 120)) return "Age must be a whole number between 0 and 120";
  for (const field of Object.keys(VARCHAR_LIMITS)) {
    if (body[field] !== undefined && body[field] !== null && body[field].length > VARCHAR_LIMITS[field]) return "Invalid value: " + field + " is too long";
  }
  if (body.date_of_birth !== undefined && body.date_of_birth !== null && body.date_of_birth !== "") {
    const date = body.date_of_birth;
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + "T00:00:00Z") : null;
    if (!parsed || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || parsed > new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) {
      return "Invalid value: date_of_birth";
    }
  }
  if (body.client_uuid && !UUID_RE.test(body.client_uuid)) return "Invalid client_uuid";
  return null;
}
function healthWorkerPhcError(user, body) {
  if (user.role !== "HEALTH_WORKER") return null;
  const assignedPhc = typeof user.phc === "string" ? user.phc.trim() : "";
  if (!assignedPhc) return { code: "PHC_ASSIGNMENT_REQUIRED", message: "A PHC must be assigned to this Health Worker before patient registration" };
  if (body.phc && body.phc !== assignedPhc) return { code: "PHC_SCOPE_MISMATCH", message: "Patients must be registered under your assigned PHC" };
  body.phc = assignedPhc;
  return null;
}
function values(body) { return FIELDS.map(function (f) { return body[f] === "" || body[f] === undefined ? null : body[f]; }); }
function placeholders(from, count) { return Array.from({ length: count }, function (x, i) { return "$" + (from + i); }).join(","); }

// POST /api/patients. With client_uuid (offline sync) a retried request returns the record created the first time.
async function createPatient(req, res, next) {
  try {
    const body = normalizePatient(req.body);
    const scopeError = healthWorkerPhcError(req.user, body);
    if (scopeError) return res.status(403).json(scopeError);
    const error = validatePatient(body);
    if (error) return res.status(400).json({ message: error });
    if (body.client_uuid) {
      const prior = await query("SELECT * FROM patients WHERE client_uuid=$1", [body.client_uuid]);
      if (prior.rows[0]) {
        if (prior.rows[0].created_by !== req.user.id) return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
        return res.status(200).json(Object.assign({ sync_replayed: true }, serializePatient(prior.rows[0])));
      }
    }
    // Duplicate check (also enforced by a unique index in the database)
    const dup = await query("SELECT patient_code FROM patients WHERE LOWER(full_name)=LOWER($1) AND mobile=$2 AND LOWER(village)=LOWER($3)",
      [body.full_name, body.mobile, body.village]);
    if (dup.rows[0]) return res.status(409).json({ code: "DUPLICATE_PATIENT", message: "Patient already registered with ID " + dup.rows[0].patient_code });
    if (!body.phc) body.phc = req.user.phc;
    let result;
    // Two registrations at the same moment can pick the same next code; retry with a fresh code
    for (let attempt = 0; ; attempt++) {
      const code = await generatePatientCode();
      try {
        result = await query(
          "INSERT INTO patients (patient_code," + FIELDS.join(",") + ",created_by,client_uuid) VALUES (" + placeholders(1, FIELDS.length + 3) +
            ") ON CONFLICT (client_uuid) WHERE client_uuid IS NOT NULL DO NOTHING RETURNING *",
          [code].concat(values(body), [req.user.id, body.client_uuid || null]));
        if (!result.rows[0] && body.client_uuid) {
          const prior = await query("SELECT * FROM patients WHERE client_uuid=$1", [body.client_uuid]);
          if (!prior.rows[0] || prior.rows[0].created_by !== req.user.id) {
            return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
          }
          return res.status(200).json(Object.assign({ sync_replayed: true }, serializePatient(prior.rows[0])));
        }
        break;
      } catch (err) {
        if (err.code === "23505" && err.constraint === "uq_patient_identity") {
          return res.status(409).json({ code: "DUPLICATE_PATIENT", message: "Patient already registered with the same name, mobile number and village" });
        }
        if (err.code !== "23505" || err.constraint !== "patients_patient_code_key" || attempt >= 4) throw err;
      }
    }
    await auditReq(req, "CREATE", "patients", result.rows[0].id, body.client_uuid ? { source: "offline_sync" } : null);
    res.status(201).json(serializePatient(result.rows[0]));
  } catch (err) { next(err); }
}

async function updatePatient(req, res, next) {
  try {
    const body = normalizePatient(req.body);
    const scopeError = healthWorkerPhcError(req.user, body);
    if (scopeError) return res.status(403).json(scopeError);
    if (!(await canAccessPatient(req.user, req.params.id))) return res.status(404).json({ message: "Patient not found" });
    const error = validatePatient(body);
    if (error) return res.status(400).json({ message: error });
    // Only fields present in the request are changed
    const sent = FIELDS.filter(function (f) { return body[f] !== undefined; });
    if (!sent.length) return res.status(400).json({ message: "Nothing to update" });
    const sets = sent.map(function (f, i) { return f + "=$" + (i + 1); }).join(",");
    const params = sent.map(function (f) { return body[f] === "" ? null : body[f]; }).concat([req.params.id]);
    const result = await query("UPDATE patients SET " + sets + ", updated_at=NOW() WHERE id=$" + params.length + " RETURNING *", params);
    await auditReq(req, "UPDATE", "patients", req.params.id, { fields: sent });
    res.json(serializePatient(result.rows[0]));
  } catch (err) { next(err); }
}

// Record-retention rule: patients are never deleted, only deactivated
async function deactivatePatient(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.params.id))) return res.status(404).json({ message: "Patient not found" });
    await query("UPDATE patients SET is_active=FALSE, updated_at=NOW() WHERE id=$1", [req.params.id]);
    await auditReq(req, "DEACTIVATE", "patients", req.params.id, { from: "ACTIVE", to: "INACTIVE" });
    res.json({ message: "Patient deactivated (record retained)" });
  } catch (err) { next(err); }
}

// POST /api/patients/:id/consents { purposes: [...], consent_given, language, version, witness_name }
// One row per purpose; refusals and withdrawals are recorded as new rows, never by editing old ones.
async function addConsent(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.params.id))) return res.status(404).json({ message: "Patient not found" });
    const purposes = Array.isArray(req.body.purposes) ? req.body.purposes : [];
    if (!purposes.length || purposes.some(function (p) { return !PURPOSES.includes(p); }) || new Set(purposes).size !== purposes.length) {
      return res.status(400).json({ code: "CONSENT_PURPOSE_REQUIRED", message: "Select at least one valid consent purpose" });
    }
    const clientIds = req.body.client_uuids || {};
    if (!clientIds || typeof clientIds !== "object" || Array.isArray(clientIds) ||
        Object.keys(clientIds).some(function (p) { return !purposes.includes(p) || !UUID_RE.test(clientIds[p]); })) {
      return res.status(400).json({ code: "INVALID_CLIENT_UUID", message: "Invalid consent synchronization id" });
    }
    const given = req.body.consent_given !== false;
    const language = req.body.language === "te" ? "te" : "en";
    const version = String(req.body.version || CURRENT_VERSION).slice(0, 20);
    const witness = req.body.witness_name || null;
    const rows = [];
    const createdPurposes = [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const purpose of purposes) {
        const r = await client.query(
          `INSERT INTO consents (patient_id, consent_given, consent_type, purpose, consent_language, consent_version, witness_name, recorded_by, client_uuid)
           VALUES ($1,$2,$3,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (client_uuid) WHERE client_uuid IS NOT NULL DO NOTHING RETURNING *`,
          [req.params.id, given, purpose, language, version, witness, req.user.id, clientIds[purpose] || null]);
        if (r.rows[0]) {
          rows.push(r.rows[0]);
          createdPurposes.push(purpose);
          continue;
        }
        const prior = await client.query("SELECT * FROM consents WHERE client_uuid=$1", [clientIds[purpose]]);
        const row = prior.rows[0];
        if (!row || row.patient_id !== Number(req.params.id) || row.recorded_by !== req.user.id || row.purpose !== purpose ||
            row.consent_given !== given || row.consent_language !== language || row.consent_version !== version || row.witness_name !== witness) {
          const conflict = new Error("Consent synchronization id belongs to a different record");
          conflict.code = "SYNC_ID_CONFLICT";
          throw conflict;
        }
        rows.push(row);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "SYNC_ID_CONFLICT") {
        return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate consent record: this entry already exists" });
      }
      throw err;
    } finally {
      client.release();
    }
    for (const purpose of createdPurposes) {
      await auditReq(req, given ? "CONSENT" : "CONSENT_WITHDRAWN", "patients", req.params.id, { purpose: purpose, version: version, language: language });
    }
    res.status(createdPurposes.length === purposes.length ? 201 : 200).json({ consents: rows, status: await consentStatus(req.params.id), sync_replayed: createdPurposes.length === 0 });
  } catch (err) { next(err); }
}

// GET /api/patients/:id/consents -> full history + current status per purpose
async function listConsents(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.params.id))) return res.status(404).json({ message: "Patient not found" });
    const r = await query(`SELECT c.id, c.purpose, c.consent_given, c.consent_language, c.consent_version, c.witness_name, c.created_at,
      u.full_name AS recorded_by_name FROM consents c LEFT JOIN users u ON u.id=c.recorded_by WHERE c.patient_id=$1 ORDER BY c.created_at DESC, c.id DESC`, [req.params.id]);
    res.json({ history: r.rows, status: await consentStatus(req.params.id), current_version: CURRENT_VERSION });
  } catch (err) { next(err); }
}

// Full chronological timeline for the patient profile (longitudinal record)
async function getHistory(req, res, next) {
  try {
    const id = req.params.id;
    if (!(await canAccessPatient(req.user, id))) return res.status(404).json({ message: "Patient not found" });
    // detail = English summary (kept for compatibility); params = the same facts as fields so the UI can translate them
    const sql = `
      SELECT 'REGISTRATION' AS type, created_at AS at, 'Registered as ' || patient_code AS detail, id AS ref, json_build_object('code', patient_code) AS params FROM patients WHERE id=$1
      UNION ALL SELECT 'CONSENT', created_at, 'Consent ' || COALESCE(purpose,'') || CASE WHEN consent_given THEN ' given' ELSE ' refused/withdrawn' END, id, json_build_object('purpose', purpose, 'given', consent_given) FROM consents WHERE patient_id=$1
      UNION ALL SELECT 'SCREENING', screening_date, 'Screening #' || id || ' (' || status || ')', id, json_build_object('id', id, 'status', status) FROM screenings WHERE patient_id=$1
      UNION ALL SELECT 'PHOTO', created_at, 'Oral photo: ' || oral_view || ' (quality ' || quality_status || ')', screening_id, json_build_object('view', oral_view, 'quality', quality_status) FROM images WHERE patient_id=$1
      UNION ALL SELECT 'AI_ANALYSIS', a.created_at, 'AI analysis ' || a.status, a.screening_id, json_build_object('status', COALESCE(a.outcome, a.status)) FROM ai_analyses a JOIN screenings s ON s.id=a.screening_id WHERE s.patient_id=$1
      UNION ALL SELECT 'MO_REVIEW', r.created_at, 'Review: ' || r.decision || COALESCE(' / ' || r.clinical_impression,''), r.screening_id, json_build_object('decision', r.decision, 'impression', r.clinical_impression) FROM clinical_reviews r JOIN screenings s ON s.id=r.screening_id WHERE s.patient_id=$1
      UNION ALL SELECT 'REFERRAL', created_at, 'Referred to ' || hospital_name || ' (' || priority || ', ' || status || ')', id, json_build_object('hospital', hospital_name, 'priority', priority, 'status', status) FROM referrals WHERE patient_id=$1
      UNION ALL SELECT 'APPOINTMENT', created_at, 'Appointment ' || appointment_date || ' ' || appointment_time || ' (' || status || ')', id, json_build_object('date', appointment_date, 'time', appointment_time, 'status', status) FROM appointments WHERE patient_id=$1
      UNION ALL SELECT 'CONSULTATION', created_at, 'Consultation: ' || COALESCE(outcome,'notes added'), id, json_build_object('outcome', outcome) FROM consultations WHERE patient_id=$1
      UNION ALL SELECT 'DIAGNOSTIC', updated_at, investigation_type || ' (' || status || ')', id, json_build_object('test', investigation_type, 'status', status) FROM investigations WHERE patient_id=$1
      UNION ALL SELECT 'DIAGNOSIS', created_at, 'Diagnosis category: ' || category, id, json_build_object('category', category) FROM diagnoses WHERE patient_id=$1
      UNION ALL SELECT 'TREATMENT', updated_at, 'Treatment: ' || status, id, json_build_object('status', status, 'facility', facility) FROM treatments WHERE patient_id=$1
      UNION ALL SELECT 'FOLLOW_UP', created_at, task_type || ' task (' || status || ')', id, json_build_object('task', task_type, 'status', status) FROM navigation_tasks WHERE patient_id=$1
      UNION ALL SELECT 'CONTACT_ATTEMPT', created_at, 'Contact attempt: ' || outcome, task_id, json_build_object('channel', channel, 'outcome', outcome) FROM contact_attempts WHERE patient_id=$1
      UNION ALL SELECT 'REMINDER', created_at, 'Reminder ' || channel || ' (' || status || ')', id, json_build_object('channel', channel, 'status', status) FROM reminders WHERE patient_id=$1
      ORDER BY at ASC`;
    const result = await query(sql, [id]);
    auditAccess(req, Number(id), "history");
    res.json(result.rows);
  } catch (err) { next(err); }
}

module.exports = { listPatients, getPatient, createPatient, updatePatient, deactivatePatient, addConsent, listConsents, getHistory, canAccessPatient, logAudit, serializePatient };
