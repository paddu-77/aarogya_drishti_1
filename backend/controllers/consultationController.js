const { query, pool } = require("../config/db");
const { auditInTransaction } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");
const { missingConsents, missingResponse } = require("../utils/consent");

async function listConsultations(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT c.*, p.full_name, p.patient_code, u.full_name AS specialist_name FROM consultations c
      JOIN patients p ON p.id=c.patient_id LEFT JOIN users u ON u.id=c.specialist_id WHERE 1=1`;
    if (req.query.patient_id) { params.push(req.query.patient_id); sql += " AND c.patient_id=$" + params.length; }
    sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY c.created_at DESC", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// POST /api/consultations. Consultations linked to a VIDEO appointment need TELEMEDICINE consent.
async function createConsultation(req, res, next) {
  try {
    const b = req.body;
    if (!b.patient_id) return res.status(400).json({ message: "patient_id is required" });
    if (!b.notes && !b.recommendation && !b.outcome) return res.status(400).json({ message: "Add consultation notes, a recommendation or an outcome" });
    const clinicalReason = String(b.reason || b.notes || b.recommendation || b.outcome || "").trim();
    if (!clinicalReason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for creating this consultation" });
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    let appt = null;
    if (b.appointment_id) {
      const a = await query("SELECT * FROM appointments WHERE id=$1 AND patient_id=$2", [b.appointment_id, b.patient_id]);
      appt = a.rows[0];
      if (!appt) return res.status(404).json({ message: "Appointment not found" });
      if (appt.mode === "VIDEO" && req.user.role === "SPECIALIST" && appt.specialist_id !== req.user.id) {
        return res.status(403).json({ message: "Only the assigned specialist can record this video consultation" });
      }
      if (appt.mode === "VIDEO") {
        const missing = await missingConsents(b.patient_id, ["TELEMEDICINE"]);
        if (missing.length) return missingResponse(res, missing);
        if (b.is_demo_call === false) {
          const participants = await query(
            `SELECT s.id FROM video_sessions s
             WHERE s.appointment_id=$1 AND s.ended_at IS NULL AND s.expires_at>NOW()
               AND EXISTS (SELECT 1 FROM video_session_participants vsp WHERE vsp.session_id=s.id AND vsp.side='host')
               AND EXISTS (SELECT 1 FROM video_session_participants vsp WHERE vsp.session_id=s.id AND vsp.side='guest')
             ORDER BY s.created_at DESC LIMIT 1`,
            [appt.id]);
          if (!participants.rows[0]) {
            return res.status(409).json({
              code: "VIDEO_PARTICIPANTS_NOT_CONNECTED",
              message: "Both the patient and assigned clinician must join the video meeting before it can be completed",
            });
          }
        }
      }
    }
    const notes = b.notes == null ? null : String(b.notes);
    const recommendation = b.recommendation == null ? null : String(b.recommendation);
    const outcome = b.outcome == null ? null : String(b.outcome);
    if (notes && notes.length > 10000 || recommendation && recommendation.length > 5000 || outcome && outcome.length > 1000) {
      return res.status(400).json({ code: "CONSULTATION_CONTENT_TOO_LONG", message: "Consultation notes, recommendation or outcome exceeds the allowed length" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query(
        "INSERT INTO consultations (appointment_id,patient_id,specialist_id,notes,recommendation,outcome,is_demo_call,patient_release_status,clinical_action_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,'UNDER_REVIEW',$8) RETURNING *",
        [b.appointment_id || null, b.patient_id, req.user.id, notes, recommendation, outcome, b.is_demo_call !== false, clinicalReason.slice(0, 2000)]);
      if (appt && b.mark_completed && ["REQUESTED", "CONFIRMED", "RESCHEDULED"].includes(appt.status)) {
        await client.query("UPDATE appointments SET status='COMPLETED', attendance_marked_at=NOW(), attendance_marked_by=$2, updated_at=NOW() WHERE id=$1", [appt.id, req.user.id]);
      }
      if (appt && appt.mode === "VIDEO" && b.is_demo_call === false && b.mark_completed) {
        await client.query(
          "UPDATE video_sessions SET ended_at=NOW() WHERE appointment_id=$1 AND ended_at IS NULL",
          [appt.id]);
        await client.query(
          "UPDATE video_session_participants SET left_at=COALESCE(left_at,NOW()) WHERE session_id IN (SELECT id FROM video_sessions WHERE appointment_id=$1)",
          [appt.id]);
      }
      await auditInTransaction(client, req, "CONSULTATION_CREATED", "consultations", r.rows[0].id, { video: appt ? appt.mode === "VIDEO" : false });
      await client.query("COMMIT");
      res.status(201).json(r.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function updateConsultation(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const found = await query("SELECT * FROM consultations WHERE id=$1", [id]);
    const consultation = found.rows[0];
    if (!consultation || !(await canAccessPatient(req.user, consultation.patient_id))) {
      return res.status(404).json({ message: "Consultation not found" });
    }
    if (req.user.role === "SPECIALIST" && consultation.specialist_id !== req.user.id) {
      return res.status(403).json({ message: "Only the assigned specialist can edit this consultation" });
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for editing this consultation" });
    const notes = req.body.notes === undefined ? consultation.notes : String(req.body.notes);
    const recommendation = req.body.recommendation === undefined ? consultation.recommendation : String(req.body.recommendation);
    const outcome = req.body.outcome === undefined ? consultation.outcome : String(req.body.outcome);
    if ((!notes || !notes.trim()) && (!recommendation || !recommendation.trim()) && (!outcome || !outcome.trim())) {
      return res.status(400).json({ message: "A consultation note, recommendation or outcome is required" });
    }
    if (notes && notes.length > 10000 || recommendation && recommendation.length > 5000 || outcome && outcome.length > 1000) {
      return res.status(400).json({ code: "CONSULTATION_CONTENT_TOO_LONG", message: "Consultation notes, recommendation or outcome exceeds the allowed length" });
    }
    const changed = notes !== consultation.notes || recommendation !== consultation.recommendation || outcome !== consultation.outcome;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT * FROM consultations WHERE id=$1 FOR UPDATE", [id]);
      const current = locked.rows[0];
      if (!current || !(await canAccessPatient(req.user, current.patient_id))) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "Consultation not found" });
      }
      if (req.user.role === "SPECIALIST" && current.specialist_id !== req.user.id) {
        await client.query("ROLLBACK");
        return res.status(403).json({ message: "Only the assigned specialist can edit this consultation" });
      }
      const revoke = changed && !!current.patient_released_at;
      const updated = await client.query(
        `UPDATE consultations SET notes=$1,recommendation=$2,outcome=$3,
         patient_released_at=CASE WHEN $5 THEN NULL ELSE patient_released_at END,
         patient_released_by=CASE WHEN $5 THEN NULL ELSE patient_released_by END,
         patient_release_status=CASE WHEN $5 THEN CASE WHEN patient_released_at IS NOT NULL THEN 'RELEASE_REVOKED' ELSE 'UPDATED_RESULT' END ELSE patient_release_status END,
         patient_release_revoked_at=CASE WHEN $5 AND patient_released_at IS NOT NULL THEN NOW() ELSE patient_release_revoked_at END,
         patient_release_revocation_reason=CASE WHEN $5 AND patient_released_at IS NOT NULL THEN $6 ELSE patient_release_revocation_reason END,
         clinical_action_reason=$7,
         patient_approved_at=CASE WHEN $5 THEN NULL ELSE patient_approved_at END,
         patient_approved_by=CASE WHEN $5 THEN NULL ELSE patient_approved_by END,
         patient_approval_reason=CASE WHEN $5 THEN NULL ELSE patient_approval_reason END,
         updated_at=NOW() WHERE id=$4 RETURNING *`,
        [notes, recommendation, outcome, id, changed, reason.slice(0, 2000), reason.slice(0, 2000)]);
      await auditInTransaction(client, req, revoke ? "RESULT_RELEASE_REVOKED" : "CONSULTATION_UPDATED", "consultations", id,
        { assessment_changed: changed, release_revoked: revoke });
      await client.query("COMMIT");
      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function approveConsultation(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const found = await query("SELECT id,patient_id,specialist_id,notes,recommendation,outcome FROM consultations WHERE id=$1", [id]);
    const consultation = found.rows[0];
    if (!consultation || !(await canAccessPatient(req.user, consultation.patient_id))) return res.status(404).json({ message: "Consultation not found" });
    if (req.user.role === "SPECIALIST" && consultation.specialist_id !== req.user.id) {
      return res.status(403).json({ message: "Only the assigned specialist can approve this consultation" });
    }
    if ((!consultation.notes || !consultation.notes.trim()) && (!consultation.recommendation || !consultation.recommendation.trim()) && !consultation.outcome) {
      return res.status(409).json({ code: "CONSULTATION_CONTENT_REQUIRED", message: "Add consultation details before approval" });
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for approving this consultation" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE consultations SET patient_release_status='APPROVED', patient_approved_at=NOW(), patient_approved_by=$3,
         patient_approval_reason=$4, updated_at=NOW() WHERE id=$1 AND patient_id=$2 RETURNING id,patient_release_status`,
        [id, consultation.patient_id, req.user.id, reason.slice(0, 2000)]);
      await auditInTransaction(client, req, "RESULT_APPROVED", "consultations", id, { status: updated.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function releaseToPatient(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const found = await query("SELECT id, patient_id, specialist_id, patient_release_status FROM consultations WHERE id=$1", [id]);
    const consultation = found.rows[0];
    if (!consultation || !(await canAccessPatient(req.user, consultation.patient_id))) {
      return res.status(404).json({ message: "Consultation not found" });
    }
    if (req.user.role === "SPECIALIST" && consultation.specialist_id !== req.user.id) {
      return res.status(403).json({ message: "Only the assigned specialist can release this consultation" });
    }
    if (consultation.patient_release_status !== "APPROVED") return res.status(409).json({ code: "APPROVAL_REQUIRED", message: "Approve the consultation before releasing it" });
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for releasing this consultation" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT id,patient_id,specialist_id FROM consultations WHERE id=$1 FOR UPDATE", [id]);
      const current = locked.rows[0];
      if (!current || !(await canAccessPatient(req.user, current.patient_id))) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "Consultation not found" });
      }
      if (req.user.role === "SPECIALIST" && current.specialist_id !== req.user.id) {
        await client.query("ROLLBACK");
        return res.status(403).json({ message: "Only the assigned specialist can release this consultation" });
      }
      const released = await client.query(
        `UPDATE consultations SET patient_released_at=NOW(), patient_released_by=$2, patient_release_status='RELEASED_TO_PATIENT',
         patient_release_reason=$3, patient_release_revoked_at=NULL, patient_release_revocation_reason=NULL, updated_at=NOW()
         WHERE id=$1 RETURNING patient_released_at,patient_release_status`,
        [id, req.user.id, reason.slice(0, 1000)]);
      await auditInTransaction(client, req, "RESULT_RELEASED", "consultations", id, { status: released.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(released.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

// Jitsi configuration returned to staff without exposing any server-side credentials.
function videoConfig(req, res) {
  const appId = String(process.env.JITSI_JAAS_APP_ID || "").trim();
  const keyId = String(process.env.JITSI_JAAS_KEY_ID || "").trim();
  const privateKey = String(process.env.JITSI_JAAS_PRIVATE_KEY || "").trim();
  const domain = String(process.env.JITSI_DOMAIN || (appId ? "8x8.vc" : "meet.jit.si"))
    .trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const jaasEnabled = !!(appId || keyId || privateKey);
  const jaasConfigured = !!(appId && keyId && privateKey);
  const jaasDomainValid = ["8x8.vc", "stage.8x8.vc"].includes(domain.toLowerCase());
  res.json({
    provider: jaasConfigured ? "jaas" : domain.toLowerCase() === "meet.jit.si" ? "meet.jit.si" : "self-hosted",
    configured: /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(domain) &&
      (!jaasEnabled || jaasConfigured && jaasDomainValid) &&
      (domain.toLowerCase() !== "8x8.vc" || jaasConfigured),
    domain: domain,
    public_instance: domain.toLowerCase() === "meet.jit.si",
  });
}
module.exports = { listConsultations, createConsultation, updateConsultation, approveConsultation, releaseToPatient, videoConfig };
