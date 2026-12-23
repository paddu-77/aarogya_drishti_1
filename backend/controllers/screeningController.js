const path = require("path");
const fs = require("fs");
const { pool, query } = require("../config/db");
const { auditReq, auditAccess, auditInTransaction } = require("../utils/audit");
const { canAccessPatient, scopeSql } = require("../utils/access");
const { missingConsents, missingResponse } = require("../utils/consent");
const { serializePatient } = require("./patientController");
const imageInspect = require("../utils/imageInspect");
const { inspectImage } = require("../utils/imageQuality");
const oralApi = require("../services/oralApiService");

const HABITS = ["TOBACCO_CHEWING","GUTKHA","PAN_MASALA","ARECA_NUT","KHAINI","CIGARETTE","REVERSE_SMOKING","ALCOHOL","OTHER"];
const SYMPTOMS = ["PERSISTENT_ULCER","WHITE_PATCHES","RED_PATCHES","MOUTH_PAIN","BURNING","DIFFICULTY_SWALLOWING","RESTRICTED_OPENING","ABNORMAL_GROWTH","BLEEDING"];
const VIEWS = ["TONGUE","INNER_CHEEK","GUMS","PALATE","FLOOR_OF_MOUTH"];
const BODY_SITES = ["TONGUE_DORSUM","TONGUE_LATERAL_LEFT","TONGUE_LATERAL_RIGHT","TONGUE_VENTRAL","BUCCAL_MUCOSA_LEFT","BUCCAL_MUCOSA_RIGHT",
  "UPPER_GUMS","LOWER_GUMS","HARD_PALATE","SOFT_PALATE","FLOOR_OF_MOUTH","UPPER_LIP","LOWER_LIP","RETROMOLAR_LEFT","RETROMOLAR_RIGHT"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Device-measured flags that make an image insufficient for AI analysis
const BLOCKING_FLAGS = ["BLURRED", "TOO_DARK", "OVEREXPOSED", "GLARE", "RESOLUTION_TOO_LOW", "RESOLUTION_TOO_HIGH", "ASPECT_RATIO_INVALID", "UNREADABLE"];

function publicAnalysis(row) {
  const analysis = Object.assign({}, row);
  delete analysis.raw_response;
  return analysis;
}

// Loads a screening and checks the user may see its patient
async function loadScreening(user, id) {
  const r = await query("SELECT * FROM screenings WHERE id=$1", [parseInt(id, 10) || 0]);
  const s = r.rows[0];
  if (!s || !(await canAccessPatient(user, s.patient_id))) return null;
  return s;
}

// POST /api/screenings { patient_id, client_uuid? } -> needs clinical-examination and data-processing consent
async function createScreening(req, res, next) {
  try {
    const patientId = req.body.patient_id;
    if (!patientId || !(await canAccessPatient(req.user, patientId))) return res.status(404).json({ message: "Patient not found" });
    if (req.body.client_uuid) {
      if (!UUID_RE.test(req.body.client_uuid)) return res.status(400).json({ message: "Invalid client_uuid" });
      const prior = await query("SELECT * FROM screenings WHERE client_uuid=$1", [req.body.client_uuid]);
      if (prior.rows[0]) {
        if (prior.rows[0].patient_id !== Number(patientId) || prior.rows[0].health_worker_id !== req.user.id) {
          return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
        }
        return res.status(200).json(Object.assign({ sync_replayed: true }, prior.rows[0]));
      }
    }
    const missing = await missingConsents(patientId, ["CLINICAL_EXAMINATION", "DATA_PROCESSING"]);
    if (missing.length) return missingResponse(res, missing);
    const consent = await query("SELECT id FROM consents WHERE patient_id=$1 AND consent_given AND purpose IN ('CLINICAL_EXAMINATION','LEGACY_SCREENING_AND_IMAGING') ORDER BY created_at DESC LIMIT 1", [patientId]);
    const r = await query("INSERT INTO screenings (patient_id, health_worker_id, consent_id, client_uuid) VALUES ($1,$2,$3,$4) " +
      "ON CONFLICT (client_uuid) WHERE client_uuid IS NOT NULL DO NOTHING RETURNING *",
      [patientId, req.user.id, consent.rows[0] ? consent.rows[0].id : null, req.body.client_uuid || null]);
    if (!r.rows[0] && req.body.client_uuid) {
      const prior = await query("SELECT * FROM screenings WHERE client_uuid=$1", [req.body.client_uuid]);
      if (!prior.rows[0] || prior.rows[0].patient_id !== Number(patientId) || prior.rows[0].health_worker_id !== req.user.id) {
        return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
      }
      return res.status(200).json(Object.assign({ sync_replayed: true }, prior.rows[0]));
    }
    await auditReq(req, "CREATE", "screenings", r.rows[0].id, { to: "DRAFT", source: req.body.client_uuid ? "offline_sync" : "online" });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

async function listScreenings(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT s.*, p.full_name, p.patient_code, p.village,
      (SELECT COUNT(*)::int FROM images i WHERE i.screening_id=s.id) AS image_count,
      (SELECT COALESCE(outcome, status) FROM ai_analyses a WHERE a.screening_id=s.id ORDER BY created_at DESC LIMIT 1) AS ai_status,
      (SELECT is_urgent FROM clinical_reviews c WHERE c.screening_id=s.id ORDER BY created_at DESC LIMIT 1) AS is_urgent,
      (SELECT COUNT(*)::int FROM image_replacement_requests q
        WHERE q.screening_id=s.id AND q.status='REPLACEMENT_SUBMITTED') AS pending_image_replacements
      FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE 1=1`;
    if (req.query.status) { params.push(req.query.status.split(",")); sql += " AND s.status = ANY($" + params.length + ")"; }
    if (req.query.patient_id) { params.push(req.query.patient_id); sql += " AND s.patient_id=$" + params.length; }
    sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY s.screening_date DESC LIMIT 200", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// Full case details for review screens
async function getScreening(req, res, next) {
  try {
    const s = await loadScreening(req.user, req.params.id);
    if (!s) return res.status(404).json({ message: "Screening not found" });
    const id = s.id;
    const [patient, habits, symptoms, images, ai, reviews, previous, referrals, imageReplacementRequests] = await Promise.all([
      query("SELECT * FROM patients WHERE id=$1", [s.patient_id]),
      query("SELECT * FROM screening_habits WHERE screening_id=$1", [id]),
      query("SELECT * FROM screening_symptoms WHERE screening_id=$1", [id]),
      query("SELECT * FROM images WHERE screening_id=$1 ORDER BY id", [id]),
      query(`SELECT a.id, a.screening_id, a.image_id, a.status, a.http_status, a.error_message, a.requested_by,
          a.provider, a.model_version, a.model_provenance, a.outcome, a.structured_output, a.image_quality, a.attempts,
          a.localization, a.created_at, a.patient_release_status, a.patient_released_at, i.oral_view, i.body_site
        FROM ai_analyses a LEFT JOIN images i ON i.id=a.image_id WHERE a.screening_id=$1 ORDER BY a.created_at DESC`, [id]),
      query("SELECT r.*, u.full_name AS officer_name FROM clinical_reviews r JOIN users u ON u.id=r.medical_officer_id WHERE screening_id=$1 ORDER BY r.created_at DESC", [id]),
      query("SELECT id, status, screening_date FROM screenings WHERE patient_id=$1 AND id<>$2 ORDER BY screening_date DESC", [s.patient_id, id]),
      query("SELECT * FROM referrals WHERE screening_id=$1", [id]),
      query(`SELECT q.*, doctor.full_name AS requesting_doctor_name,
          COALESCE((SELECT json_agg(json_build_object('status',e.status,'reason',e.reason,'other_reason',e.other_reason,
            'patient_instructions',e.patient_instructions,'replacement_image_id',e.replacement_image_id,'created_at',e.created_at)
            ORDER BY e.created_at) FROM image_replacement_events e WHERE e.request_id=q.id),'[]'::json) AS history
        FROM image_replacement_requests q JOIN users doctor ON doctor.id=q.requested_by_user_id
        WHERE q.screening_id=$1 ORDER BY q.created_at DESC`, [id]),
    ]);
    auditAccess(req, s.patient_id, "screening:" + id);
    res.json({ screening: s, patient: serializePatient(patient.rows[0]), habits: habits.rows, symptoms: symptoms.rows, images: images.rows,
      ai_analyses: ai.rows.map(publicAnalysis), reviews: reviews.rows, previous_screenings: previous.rows, referrals: referrals.rows,
      image_replacement_requests: imageReplacementRequests.rows });
  } catch (err) { next(err); }
}

// PUT /api/screenings/:id/habits  { habits: [{habit,duration_years,frequency,notes}] }  (idempotent: replaces the set)
async function saveHabits(req, res, next) {
  try {
    const s = await loadScreening(req.user, req.params.id);
    if (!s) return res.status(404).json({ message: "Screening not found" });
    const list = req.body.habits === undefined ? [] : req.body.habits;
    if (!Array.isArray(list)) return res.status(400).json({ message: "Habits must be an array" });
    for (const h of list) {
      if (!h || typeof h !== "object" || !HABITS.includes(h.habit)) return res.status(400).json({ message: "Unknown habit" });
      if (h.duration_years !== undefined && h.duration_years !== null && (!Number.isFinite(Number(h.duration_years)) || Number(h.duration_years) < 0)) {
        return res.status(400).json({ message: "Invalid habit duration" });
      }
      if (h.frequency !== undefined && h.frequency !== null && (typeof h.frequency !== "string" || h.frequency.length > 60)) {
        return res.status(400).json({ message: "Invalid habit frequency" });
      }
      if (h.notes !== undefined && h.notes !== null && typeof h.notes !== "string") return res.status(400).json({ message: "Invalid habit notes" });
    }
    if (req.body.notes !== undefined && typeof req.body.notes !== "string") return res.status(400).json({ message: "Invalid screening notes" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM screenings WHERE id=$1 FOR UPDATE", [s.id]);
      await client.query("DELETE FROM screening_habits WHERE screening_id=$1", [s.id]);
      for (const h of list) {
        await client.query("INSERT INTO screening_habits (screening_id,habit,duration_years,frequency,notes) VALUES ($1,$2,$3,$4,$5)",
          [s.id, h.habit, h.duration_years || null, h.frequency || null, h.notes || null]);
      }
      if (req.body.notes !== undefined) await client.query("UPDATE screenings SET notes=$1, updated_at=NOW() WHERE id=$2", [req.body.notes, s.id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally { client.release(); }
    await auditReq(req, "UPDATE", "screening_habits", s.id, { count: list.length });
    res.json({ message: "Habits saved", count: list.length });
  } catch (err) { next(err); }
}

async function saveSymptoms(req, res, next) {
  try {
    const s = await loadScreening(req.user, req.params.id);
    if (!s) return res.status(404).json({ message: "Screening not found" });
    const list = req.body.symptoms === undefined ? [] : req.body.symptoms;
    if (!Array.isArray(list)) return res.status(400).json({ message: "Symptoms must be an array" });
    for (const x of list) {
      if (!x || typeof x !== "object" || !SYMPTOMS.includes(x.symptom)) return res.status(400).json({ message: "Unknown symptom" });
      if (x.duration_weeks !== undefined && x.duration_weeks !== null &&
          (!Number.isInteger(Number(x.duration_weeks)) || Number(x.duration_weeks) < 0)) return res.status(400).json({ message: "Invalid symptom duration" });
      if (x.notes !== undefined && x.notes !== null && typeof x.notes !== "string") return res.status(400).json({ message: "Invalid symptom notes" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM screenings WHERE id=$1 FOR UPDATE", [s.id]);
      await client.query("DELETE FROM screening_symptoms WHERE screening_id=$1", [s.id]);
      for (const x of list) {
        await client.query("INSERT INTO screening_symptoms (screening_id,symptom,duration_weeks,notes) VALUES ($1,$2,$3,$4)",
          [s.id, x.symptom, x.duration_weeks || null, x.notes || null]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally { client.release(); }
    await auditReq(req, "UPDATE", "screening_symptoms", s.id, { count: list.length });
    res.json({ message: "Symptoms saved", count: list.length });
  } catch (err) { next(err); }
}

function parseJson(text) { try { return text ? JSON.parse(text) : null; } catch (e) { return null; } }
function removeUpload(file) { if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path); }

// POST /api/screenings/:id/images  multipart: image, oral_view, body_site, annotation (JSON), quality_status,
// quality_flags (JSON array), quality_metrics (JSON), quality_notes, sha256 (device checksum), client_uuid
async function uploadImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: "Please attach a JPG or PNG image" });
    const s = await loadScreening(req.user, req.params.id);
    if (!s) { removeUpload(req.file); return res.status(404).json({ message: "Screening not found" }); }
    const b = req.body;
    if (b.client_uuid) {
      if (!UUID_RE.test(b.client_uuid)) { removeUpload(req.file); return res.status(400).json({ message: "Invalid client_uuid" }); }
      const prior = await query("SELECT * FROM images WHERE client_uuid=$1", [b.client_uuid]);
      if (prior.rows[0]) {
        removeUpload(req.file);
        if (prior.rows[0].screening_id !== s.id || prior.rows[0].uploaded_by !== req.user.id) {
          return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
        }
        return res.status(200).json(Object.assign({ sync_replayed: true }, prior.rows[0]));
      }
    }
    const missing = await missingConsents(s.patient_id, ["ORAL_PHOTOGRAPHY"]);
    if (missing.length) { removeUpload(req.file); return missingResponse(res, missing); }
    if (!VIEWS.includes(b.oral_view)) { removeUpload(req.file); return res.status(400).json({ message: "Select a valid oral view" }); }
    if (b.body_site && !BODY_SITES.includes(b.body_site)) { removeUpload(req.file); return res.status(400).json({ code: "INVALID_BODY_SITE", message: "Select a valid body site" }); }
    const buf = await fs.promises.readFile(req.file.path);
    const info = imageInspect.inspect(buf, req.file.mimetype);
    if (info.fatal) {
      removeUpload(req.file);
      if (info.flags.some(function (flag) { return BLOCKING_FLAGS.includes(flag); })) {
        await auditReq(req, "REJECT", "screenings", s.id, { reason: "IMAGE_NOT_SUITABLE", flags: info.flags });
        return res.status(422).json({ code: "IMAGE_NOT_SUITABLE", quality_status: "POOR", flags: info.flags, message: info.fatal });
      }
      await auditReq(req, "REJECT", "screenings", s.id, { reason: "IMAGE_INVALID", flags: info.flags });
      return res.status(400).json({ code: "IMAGE_INVALID", flags: info.flags, message: info.fatal });
    }
    const inspected = await inspectImage(buf, req.file.mimetype);
    if (inspected.fatal) {
      removeUpload(req.file);
      await auditReq(req, "REJECT", "screenings", s.id, { reason: "IMAGE_INVALID", flags: inspected.flags });
      return res.status(400).json({ code: "IMAGE_INVALID", flags: inspected.flags, message: inspected.fatal });
    }
    const flags = Array.from(new Set(info.flags.concat(inspected.flags)));
    if (flags.some(function (flag) { return BLOCKING_FLAGS.includes(flag); })) {
      removeUpload(req.file);
      await auditReq(req, "REJECT", "screenings", s.id, { reason: "IMAGE_NOT_SUITABLE", flags: flags, metrics: inspected.metrics });
      return res.status(422).json({ code: "IMAGE_NOT_SUITABLE", quality_status: "POOR", flags: flags, metrics: inspected.metrics,
        width: inspected.width, height: inspected.height, message: "Image quality is not suitable for screening. Please capture a clearer image." });
    }
    if (b.sha256 && String(b.sha256).toLowerCase() !== info.sha256) {
      removeUpload(req.file);
      return res.status(400).json({ code: "CHECKSUM_MISMATCH", message: "Image checksum does not match; the file was damaged during upload. Please retry." });
    }
    const quality = "ACCEPTABLE";
    const annotation = parseJson(b.annotation);
    const qualityFlags = { flags: flags, metrics: inspected.metrics, orientation: inspected.orientation, checked_by: ["server"] };
    const r = await query(
      `INSERT INTO images (screening_id,patient_id,oral_view,file_name,mime_type,file_size,quality_status,quality_notes,uploaded_by,
         sha256,width,height,quality_flags,body_site,annotation,client_uuid)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (client_uuid) WHERE client_uuid IS NOT NULL DO NOTHING RETURNING *`,
      [s.id, s.patient_id, b.oral_view, req.file.filename, inspected.type, req.file.size, quality,
        "sharpness=" + inspected.metrics.sharpness + ", brightness=" + inspected.metrics.brightness + ", glare=" + inspected.metrics.glare_pct + "%",
        req.user.id, info.sha256, inspected.width, inspected.height, JSON.stringify(qualityFlags), b.body_site || null,
        annotation && typeof annotation === "object" ? JSON.stringify(annotation) : null, b.client_uuid || null]);
    if (!r.rows[0] && b.client_uuid) {
      removeUpload(req.file);
      const prior = await query("SELECT * FROM images WHERE client_uuid=$1", [b.client_uuid]);
      if (!prior.rows[0] || prior.rows[0].screening_id !== s.id || prior.rows[0].uploaded_by !== req.user.id) {
        return res.status(409).json({ code: "SYNC_ID_CONFLICT", message: "Duplicate record: this entry already exists" });
      }
      return res.status(200).json(Object.assign({ sync_replayed: true }, prior.rows[0]));
    }
    await auditReq(req, "VALIDATE", "images", r.rows[0].id, { screening_id: s.id, quality_status: quality, flags: flags, metrics: inspected.metrics });
    await auditReq(req, "UPLOAD", "images", r.rows[0].id, { screening_id: s.id, quality: quality });
    res.status(201).json(r.rows[0]);
  } catch (err) { removeUpload(req.file); next(err); }
}

async function deleteImage(req, res, next) {
  try {
    const r = await query("SELECT * FROM images WHERE id=$1", [parseInt(req.params.imageId, 10) || 0]);
    const img = r.rows[0];
    if (!img || !(await canAccessPatient(req.user, img.patient_id))) return res.status(404).json({ message: "Image not found" });
    const used = await query("SELECT 1 FROM ai_analyses WHERE image_id=$1 LIMIT 1", [img.id]);
    if (used.rows[0]) return res.status(409).json({ code: "IMAGE_IN_USE", message: "This image has an AI analysis record and is kept for the audit trail" });
    const replacementHistory = await query(
      "SELECT 1 FROM image_replacement_requests WHERE original_image_id=$1 OR replacement_image_id=$1 LIMIT 1", [img.id]);
    if (replacementHistory.rows[0]) return res.status(409).json({ code: "IMAGE_IN_USE", message: "This image is part of a replacement history and must be retained" });
    await query("DELETE FROM images WHERE id=$1", [img.id]);
    const file = path.join(__dirname, "../uploads", img.file_name);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    await auditReq(req, "DELETE", "images", img.id);
    res.json({ message: "Image removed" });
  } catch (err) { next(err); }
}

// GET /api/images/:imageId/file  (Authorization header only; <img> tags use signed URLs from /api/files/sign)
async function getImageFile(req, res, next) {
  try {
    const r = await query("SELECT * FROM images WHERE id=$1", [parseInt(req.params.imageId, 10) || 0]);
    const img = r.rows[0];
    if (!img || !(await canAccessPatient(req.user, img.patient_id))) return res.status(404).json({ message: "Image not found" });
    auditAccess(req, img.patient_id, "image:" + img.id);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.sendFile(path.join(__dirname, "../uploads", img.file_name));
  } catch (err) { next(err); }
}

// POST /api/screenings/:id/analyze -> every image goes to the AI API, whatever its local quality rating
async function analyzeScreening(req, res, next) {
  try {
    const s = await loadScreening(req.user, req.params.id);
    if (!s) return res.status(404).json({ message: "Screening not found" });
    const imgs = await query(`SELECT i.* FROM images i LEFT JOIN image_replacement_requests rr ON rr.replacement_image_id=i.id
      WHERE i.screening_id=$1 AND i.quality_status='ACCEPTABLE'
        AND NOT EXISTS (SELECT 1 FROM image_replacement_requests pending WHERE pending.original_image_id=i.id)
        AND (i.replacement_request_id IS NULL OR rr.status='IMAGE_ACCEPTED') ORDER BY i.id`, [s.id]);
    if (!imgs.rows.length) return res.status(400).json({ message: "Add at least one oral photograph before submitting" });
    // only_new (used by offline sync retries): images that already have a successful analysis are not re-sent
    if (req.body && req.body.only_new) {
      const done = await query("SELECT DISTINCT image_id FROM ai_analyses WHERE screening_id=$1 AND status='SUCCESS'", [s.id]);
      const doneIds = done.rows.map(function (r) { return r.image_id; });
      imgs.rows = imgs.rows.filter(function (i) { return !doneIds.includes(i.id); });
      if (!imgs.rows.length) return res.json({ analyses: [], all_failed: false, sync_replayed: true });
    }
    const results = [];
    for (const img of imgs.rows) {
      const out = await oralApi.analyzeImage(path.join(__dirname, "../uploads", img.file_name), img.mime_type, img.file_name, img.quality_status);
      const st = out.structured;
      const saved = await query(
        `INSERT INTO ai_analyses (screening_id,image_id,status,http_status,raw_response,error_message,requested_by,
           provider,model_version,model_provenance,outcome,structured_output,image_quality,attempts,localization)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [s.id, img.id, out.skipped ? "SKIPPED" : out.ok ? "SUCCESS" : "FAILED", out.httpStatus, out.data ? JSON.stringify(out.data) : null, out.error, req.user.id,
          st ? st.provider : null, st ? st.model_version : null, st ? st.model_provenance : null, st ? st.outcome : "FAILED",
          st ? JSON.stringify(st) : null, img.quality_status, out.attempts, st && st.localization ? JSON.stringify(st.localization) : null]);
      results.push(saved.rows[0]);
    }
    await auditReq(req, "AI_ANALYZE", "screenings", s.id, { results: results.map(function (r) { return r.outcome || r.status; }) });
    // The screening record is always preserved, even if the API failed
    res.json({ analyses: results.map(publicAnalysis), all_failed: results.every(function (r) { return r.status === "FAILED"; }) });
  } catch (err) { next(err); }
}

async function submitScreening(req, res, next) {
  try {
    const s = await loadScreening(req.user, req.params.id);
    if (!s) return res.status(404).json({ message: "Screening not found" });
    if (s.status !== "DRAFT" && s.status !== "RECAPTURE_REQUESTED") return res.json({ message: "Screening already submitted", sync_replayed: true });
    const imgs = await query("SELECT COUNT(*)::int AS c FROM images WHERE screening_id=$1", [s.id]);
    if (imgs.rows[0].c === 0) return res.status(400).json({ message: "Add at least one oral photograph before submitting" });
    await query("UPDATE screenings SET status='SUBMITTED', updated_at=NOW() WHERE id=$1", [s.id]);
    await query("UPDATE ai_analyses SET patient_release_status='UNDER_REVIEW' WHERE screening_id=$1 AND status='SUCCESS' AND patient_release_status='DRAFT'", [s.id]);
    await auditReq(req, "SUBMIT", "screenings", s.id, { from: s.status, to: "SUBMITTED" });
    res.json({ message: "Screening submitted for Medical Officer review" });
  } catch (err) { next(err); }
}

async function releaseAiAnalysis(req, res, next) {
  try {
    const analysisId = parseInt(req.params.analysisId, 10) || 0;
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for releasing this AI advisory" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const found = await client.query(
        `SELECT a.id,a.status,a.patient_release_status,s.id AS screening_id,s.patient_id
         FROM ai_analyses a JOIN screenings s ON s.id=a.screening_id
         WHERE a.id=$1 AND s.id=$2 FOR UPDATE`,
        [analysisId, parseInt(req.params.id, 10) || 0]);
      const analysis = found.rows[0];
      if (!analysis || !(await canAccessPatient(req.user, analysis.patient_id))) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "AI analysis not found" });
      }
      if (analysis.status !== "SUCCESS") {
        await client.query("ROLLBACK");
        return res.status(409).json({ code: "ANALYSIS_NOT_RELEASEABLE", message: "Only a successful AI advisory can be released" });
      }
      if (analysis.patient_release_status !== "APPROVED" && analysis.patient_release_status !== "UPDATED_RESULT") {
        await client.query("ROLLBACK");
        return res.status(409).json({ code: "CLINICAL_APPROVAL_REQUIRED", message: "Approve this advisory through Medical Officer review before releasing it" });
      }
      const released = await client.query(
        `UPDATE ai_analyses SET patient_released_at=NOW(), patient_released_by=$2, patient_release_status='RELEASED_TO_PATIENT',
         patient_release_reason=$3, patient_release_revoked_at=NULL, patient_release_revocation_reason=NULL
         WHERE id=$1 RETURNING id,patient_released_at,patient_release_status`,
        [analysis.id, req.user.id, reason.slice(0, 1000)]);
      await auditInTransaction(client, req, "RESULT_RELEASED", "ai_analyses", analysis.id, { status: released.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(released.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function listAnalyses(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT a.id, a.screening_id, a.image_id, a.status, a.http_status, a.error_message, a.requested_by,
      a.provider, a.model_version, a.model_provenance, a.outcome, a.structured_output, a.image_quality, a.attempts,
      a.localization, a.created_at, p.full_name, p.patient_code, i.oral_view, i.body_site
      FROM ai_analyses a JOIN screenings s ON s.id=a.screening_id
      JOIN patients p ON p.id=s.patient_id LEFT JOIN images i ON i.id=a.image_id WHERE p.is_active`;
    sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY a.created_at DESC LIMIT 100", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

function aiStatus(req, res, next) {
  oralApi.checkConnectivity().then(function (connectivity) {
    res.json(Object.assign(connectivity, {
      is_demo: process.env.ORAL_API_IS_DEMO === "true",
      provider: process.env.ORAL_API_PROVIDER || null,
    }));
  }).catch(next);
}

module.exports = { createScreening, listScreenings, getScreening, saveHabits, saveSymptoms, uploadImage, deleteImage,
  getImageFile, analyzeScreening, submitScreening, releaseAiAnalysis, listAnalyses, aiStatus, BODY_SITES };
