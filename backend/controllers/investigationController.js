const fs = require("fs");
const path = require("path");
const { query, pool } = require("../config/db");
const { requireFields } = require("../utils/validate");
const { auditReq, auditInTransaction } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");
const { detectType } = require("../utils/imageInspect");

const STATUSES = ["ADVISED","SCHEDULED","SAMPLE_COLLECTED","REPORT_PENDING","REPORT_RECEIVED","CLINICIAN_REVIEWED"];
const CLINICIANS = ["SPECIALIST", "MEDICAL_OFFICER"];

async function listInvestigations(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT i.*, p.full_name, p.patient_code FROM investigations i JOIN patients p ON p.id=i.patient_id WHERE 1=1`;
    if (req.query.status) { params.push(req.query.status); sql += " AND i.status=$" + params.length; }
    if (req.query.patient_id) { params.push(req.query.patient_id); sql += " AND i.patient_id=$" + params.length; }
    sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY i.updated_at DESC", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

async function createInvestigation(req, res, next) {
  try {
    const error = requireFields(req.body, ["patient_id", "investigation_type"]);
    if (error) return res.status(400).json({ message: error });
    if (!(await canAccessPatient(req.user, req.body.patient_id))) return res.status(404).json({ message: "Patient not found" });
    const r = await query("INSERT INTO investigations (patient_id,referral_id,investigation_type,next_action,clinical_action_reason) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [req.body.patient_id, req.body.referral_id || null, req.body.investigation_type, req.body.next_action || null,
        String(req.body.reason || req.body.next_action || req.body.investigation_type).slice(0, 2000)]);
    await auditReq(req, "CREATE", "investigations", r.rows[0].id, { to: "ADVISED" });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

function isPdf(buf) { return buf.length > 4 && buf.toString("ascii", 0, 5) === "%PDF-"; }

// PUT /api/investigations/:id  (multipart, optional "report" file). Status moves forward only.
// Navigators may update scheduling/sample status; only clinicians may write the doctor review or mark CLINICIAN_REVIEWED.
async function updateInvestigation(req, res, next) {
  const removeFile = function () { if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); };
  try {
    const b = req.body;
    const cur = await query("SELECT * FROM investigations WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
    const inv = cur.rows[0];
    if (!inv || !(await canAccessPatient(req.user, inv.patient_id))) { removeFile(); return res.status(404).json({ message: "Investigation not found" }); }
    if (b.status && !STATUSES.includes(b.status)) { removeFile(); return res.status(400).json({ message: "Invalid status" }); }
    const clinician = CLINICIANS.includes(req.user.role);
    if ((b.doctor_review || b.status === "CLINICIAN_REVIEWED") && !clinician) { removeFile(); return res.status(403).json({ message: "You do not have permission for this action" }); }
    if (req.file) {
      const head = fs.readFileSync(req.file.path).subarray(0, 16);
      if (!isPdf(head) && !detectType(head)) { removeFile(); return res.status(400).json({ code: "REPORT_INVALID", message: "Report must be a PDF, JPG or PNG file" }); }
    }
    let status = b.status || null;
    if (req.file && !status) status = "REPORT_RECEIVED";
    if (status && STATUSES.indexOf(status) < STATUSES.indexOf(inv.status)) {
      removeFile();
      return res.status(400).json({ code: "STATUS_BACKWARDS", message: "Investigation status can only move forward" });
    }
    if (status === "CLINICIAN_REVIEWED" && !(b.doctor_review || inv.doctor_review)) {
      removeFile();
      return res.status(400).json({ code: "REVIEW_REQUIRED", message: "Enter the clinician review before marking as reviewed" });
    }
    const clinicalEdit = !!req.file || b.report_summary !== undefined || b.doctor_review !== undefined || b.next_action !== undefined;
    const reason = String(b.reason || b.doctor_review || b.report_summary || b.next_action || (req.file ? "Report uploaded" : "")).trim();
    if (clinicalEdit && inv.patient_released_at && !reason) {
      removeFile();
      return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for editing a released investigation result" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT * FROM investigations WHERE id=$1 FOR UPDATE", [inv.id]);
      const current = locked.rows[0];
      if (!current || !(await canAccessPatient(req.user, current.patient_id))) {
        await client.query("ROLLBACK");
        removeFile();
        return res.status(404).json({ message: "Investigation not found" });
      }
      const revoke = clinicalEdit && !!current.patient_released_at;
      const r = await client.query(
        `UPDATE investigations SET status=COALESCE($1,status), sample_collection_date=COALESCE($2::date,sample_collection_date),
         report_file=COALESCE($3,report_file), report_summary=COALESCE($4,report_summary), doctor_review=COALESCE($5,doctor_review),
         next_action=COALESCE($6,next_action),
         clinical_action_reason=CASE WHEN $7 THEN $9 ELSE clinical_action_reason END,
         patient_released_at=CASE WHEN $8 THEN NULL ELSE patient_released_at END,
         patient_released_by=CASE WHEN $8 THEN NULL ELSE patient_released_by END,
         patient_release_status=CASE WHEN $8 THEN CASE WHEN patient_released_at IS NOT NULL THEN 'RELEASE_REVOKED' ELSE 'UPDATED_RESULT' END
           WHEN COALESCE($1,status)='CLINICIAN_REVIEWED' THEN 'APPROVED'
           WHEN $7 THEN 'UNDER_REVIEW' ELSE patient_release_status END,
         patient_approved_at=CASE WHEN $8 THEN NULL WHEN COALESCE($1,status)='CLINICIAN_REVIEWED' THEN NOW() ELSE patient_approved_at END,
         patient_approved_by=CASE WHEN $8 THEN NULL WHEN COALESCE($1,status)='CLINICIAN_REVIEWED' THEN $11 ELSE patient_approved_by END,
         patient_approval_reason=CASE WHEN $8 THEN NULL WHEN COALESCE($1,status)='CLINICIAN_REVIEWED' THEN $9 ELSE patient_approval_reason END,
         patient_release_revoked_at=CASE WHEN $8 AND patient_released_at IS NOT NULL THEN NOW() ELSE patient_release_revoked_at END,
         patient_release_revocation_reason=CASE WHEN $8 AND patient_released_at IS NOT NULL THEN $9 ELSE patient_release_revocation_reason END,
         updated_at=NOW() WHERE id=$10 RETURNING *`,
        [status, b.sample_collection_date || null, req.file ? req.file.filename : null, b.report_summary || null,
          b.doctor_review || null, b.next_action || null, clinicalEdit, revoke, reason.slice(0, 2000), inv.id, req.user.id]);
      await auditInTransaction(client, req, revoke ? "RESULT_RELEASE_REVOKED" : "INVESTIGATION_UPDATED", "investigations", inv.id,
        { from: current.status, to: r.rows[0].status, clinical_edit: clinicalEdit, release_revoked: revoke });
      await client.query("COMMIT");
      res.json(r.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { removeFile(); next(err); }
}

async function releaseToPatient(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const found = await query("SELECT id,patient_id,status,patient_release_status FROM investigations WHERE id=$1", [id]);
    const inv = found.rows[0];
    if (!inv || !(await canAccessPatient(req.user, inv.patient_id))) return res.status(404).json({ message: "Investigation not found" });
    if (!CLINICIANS.includes(req.user.role)) return res.status(403).json({ message: "Only a clinician can release this result" });
    if (inv.status !== "CLINICIAN_REVIEWED") return res.status(409).json({ code: "CLINICIAN_REVIEW_REQUIRED", message: "Review the investigation before releasing its result" });
    if (inv.patient_release_status !== "APPROVED") {
      return res.status(409).json({ code: "APPROVAL_REQUIRED", message: "Approve the investigation after review before releasing it" });
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for releasing this result" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query(
        `UPDATE investigations SET patient_released_at=NOW(), patient_released_by=$2, patient_release_status='RELEASED_TO_PATIENT',
         patient_release_reason=$3, patient_release_revoked_at=NULL, patient_release_revocation_reason=NULL, updated_at=NOW()
         WHERE id=$1 AND status='CLINICIAN_REVIEWED' AND patient_release_status='APPROVED' RETURNING patient_released_at,patient_release_status`,
        [id, req.user.id, reason.slice(0, 1000)]);
      if (!r.rows[0]) { await client.query("ROLLBACK"); return res.status(409).json({ code: "CLINICIAN_REVIEW_REQUIRED", message: "Review the investigation before releasing its result" }); }
      await auditInTransaction(client, req, "RESULT_RELEASED", "investigations", id, { status: r.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(r.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function approveResult(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const found = await query("SELECT id,patient_id,status,patient_release_status FROM investigations WHERE id=$1", [id]);
    const inv = found.rows[0];
    if (!inv || !(await canAccessPatient(req.user, inv.patient_id))) return res.status(404).json({ message: "Investigation not found" });
    if (!CLINICIANS.includes(req.user.role)) return res.status(403).json({ message: "Only a clinician can approve this result" });
    if (inv.status !== "CLINICIAN_REVIEWED") return res.status(409).json({ code: "CLINICIAN_REVIEW_REQUIRED", message: "Review the investigation before approving its result" });
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for approving this result" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query("SELECT id,patient_id,status FROM investigations WHERE id=$1 FOR UPDATE", [id]);
      if (!current.rows[0] || !(await canAccessPatient(req.user, current.rows[0].patient_id))) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "Investigation not found" });
      }
      if (current.rows[0].status !== "CLINICIAN_REVIEWED") {
        await client.query("ROLLBACK");
        return res.status(409).json({ code: "CLINICIAN_REVIEW_REQUIRED", message: "Review the investigation before approving its result" });
      }
      const updated = await client.query(
        `UPDATE investigations SET patient_release_status='APPROVED', patient_approved_at=NOW(), patient_approved_by=$2,
         patient_approval_reason=$3, updated_at=NOW() WHERE id=$1 RETURNING patient_release_status`,
        [id, req.user.id, reason.slice(0, 2000)]);
      await auditInTransaction(client, req, "RESULT_APPROVED", "investigations", id, { status: updated.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

// GET /api/investigations/:id/report (Authorization header). Browsers use /api/files signed URLs instead.
async function getReport(req, res, next) {
  try {
    const r = await query("SELECT patient_id, report_file FROM investigations WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
    if (!r.rows[0] || !r.rows[0].report_file || !(await canAccessPatient(req.user, r.rows[0].patient_id))) return res.status(404).json({ message: "No report uploaded" });
    res.setHeader("Cache-Control", "private, no-store");
    res.sendFile(path.join(__dirname, "../uploads", r.rows[0].report_file));
  } catch (err) { next(err); }
}
module.exports = { listInvestigations, createInvestigation, updateInvestigation, approveResult, releaseToPatient, getReport };
