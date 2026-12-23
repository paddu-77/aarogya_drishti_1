const { query, pool } = require("../config/db");
const { requireFields } = require("../utils/validate");
const { auditReq, auditAccess, auditInTransaction } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");

// Days allowed until the specialist assessment, by priority
const SLA_DAYS = { URGENT: 3, HIGH: 7, MEDIUM: 14, LOW: 30 };
const PRIORITIES = Object.keys(SLA_DAYS);
const OVERDUE_SQL = `(r.due_by < CURRENT_DATE AND r.status NOT IN ('COMPLETED','CLOSED') AND r.assessment_completed_at IS NULL)`;

const SELECT = `SELECT r.*, p.full_name, p.patient_code, p.village, p.mobile, mo.full_name AS officer_name, sp.full_name AS specialist_name,
  nv.full_name AS navigator_name, ${OVERDUE_SQL} AS is_overdue,
  (SELECT COUNT(*)::int FROM image_replacement_requests ir WHERE ir.referral_id=r.id AND ir.status='REPLACEMENT_SUBMITTED') AS pending_image_replacements
  FROM referrals r JOIN patients p ON p.id=r.patient_id LEFT JOIN users mo ON mo.id=r.medical_officer_id LEFT JOIN users sp ON sp.id=r.specialist_id
  LEFT JOIN users nv ON nv.id=r.navigator_id`;

// Returns the user id when it belongs to an active user of the given role, otherwise null
async function activeUserOfRole(id, role) {
  const n = parseInt(id, 10);
  if (!n) return null;
  const r = await query("SELECT id FROM users WHERE id=$1 AND role=$2 AND is_active", [n, role]);
  return r.rows[0] ? r.rows[0].id : null;
}

async function listReferrals(req, res, next) {
  try {
    const params = [];
    let sql = SELECT + " WHERE 1=1";
    if (req.query.search) { params.push("%" + req.query.search + "%"); sql += " AND (p.full_name ILIKE $" + params.length + " OR p.patient_code ILIKE $" + params.length + " OR r.hospital_name ILIKE $" + params.length + ")"; }
    if (req.query.status) { params.push(req.query.status); sql += " AND r.status=$" + params.length; }
    if (req.query.priority) { params.push(req.query.priority); sql += " AND r.priority=$" + params.length; }
    if (req.query.overdue === "1") sql += " AND " + OVERDUE_SQL;
    if (req.query.escalated === "1") sql += " AND r.escalated_at IS NOT NULL AND r.status NOT IN ('COMPLETED','CLOSED')";
    if (req.user.role === "SPECIALIST") { params.push(req.user.id); sql += " AND r.specialist_id=$" + params.length; }
    else sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY " + OVERDUE_SQL + " DESC, r.created_at DESC", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

async function loadReferral(req, id) {
  const r = await query(SELECT + " WHERE r.id=$1", [parseInt(id, 10) || 0]);
  const ref = r.rows[0];
  if (!ref) return { status: 404 };
  if (req.user.role === "SPECIALIST" && ref.specialist_id !== req.user.id) return { status: 403 };
  if (req.user.role !== "SPECIALIST" && !(await canAccessPatient(req.user, ref.patient_id))) return { status: 404 };
  return { ref: ref };
}
function denied(res, status) {
  return status === 403 ? res.status(403).json({ message: "Not assigned to you" }) : res.status(404).json({ message: "Referral not found" });
}

async function getReferral(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const ref = l.ref;
    const [reviews, consults, investigations, appts, diagnoses, treatments, reminders] = await Promise.all([
      query("SELECT * FROM clinical_reviews WHERE screening_id=$1 ORDER BY created_at DESC", [ref.screening_id]),
      query("SELECT c.*, u.full_name AS specialist_name FROM consultations c LEFT JOIN users u ON u.id=c.specialist_id WHERE c.patient_id=$1 ORDER BY c.created_at DESC", [ref.patient_id]),
      query("SELECT * FROM investigations WHERE referral_id=$1 ORDER BY created_at DESC", [ref.id]),
      query("SELECT * FROM appointments WHERE referral_id=$1 ORDER BY appointment_date DESC", [ref.id]),
      query("SELECT d.*, u.full_name AS entered_by_name FROM diagnoses d LEFT JOIN users u ON u.id=d.entered_by WHERE d.patient_id=$1 ORDER BY d.created_at DESC", [ref.patient_id]),
      query("SELECT * FROM treatments WHERE patient_id=$1 ORDER BY updated_at DESC", [ref.patient_id]),
      query("SELECT id, channel, language, status, created_at FROM reminders WHERE referral_id=$1 ORDER BY created_at DESC", [ref.id]),
    ]);
    auditAccess(req, ref.patient_id, "referral:" + ref.id);
    res.json({ referral: ref, reviews: reviews.rows, consultations: consults.rows, investigations: investigations.rows, appointments: appts.rows,
      diagnoses: diagnoses.rows, treatments: treatments.rows, reminders: reminders.rows });
  } catch (err) { next(err); }
}

// POST /api/referrals -> every referral is linked to the patient and (when given) to that patient's reviewed screening.
// Referral, screening status and the navigator follow-up task are written in one transaction.
async function createReferral(req, res, next) {
  const b = req.body;
  const error = requireFields(b, ["patient_id", "hospital_name", "specialty", "reason", "priority"]);
  if (error) return res.status(400).json({ message: error });
  if (!PRIORITIES.includes(b.priority)) return res.status(400).json({ message: "Invalid value entered" });
  if (b.referral_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.referral_date))) return res.status(400).json({ message: "Invalid value entered" });
  let client;
  try {
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    const patientId = parseInt(b.patient_id, 10);
    let screeningId = null;
    if (b.screening_id) {
      const s = await query(
        "SELECT s.id, EXISTS (SELECT 1 FROM clinical_reviews c WHERE c.screening_id=s.id) AS reviewed FROM screenings s WHERE s.id=$1 AND s.patient_id=$2",
        [parseInt(b.screening_id, 10) || 0, patientId]);
      if (!s.rows[0]) return res.status(400).json({ code: "SCREENING_MISMATCH", message: "The screening does not belong to this patient" });
      if (!s.rows[0].reviewed) return res.status(400).json({ code: "MO_REVIEW_REQUIRED", message: "Complete the Medical Officer review before creating a referral" });
      screeningId = s.rows[0].id;
    }
    const specialistId = b.specialist_id ? await activeUserOfRole(b.specialist_id, "SPECIALIST") : null;
    if (b.specialist_id && !specialistId) return res.status(400).json({ code: "INVALID_SPECIALIST", message: "Select an active specialist" });
    const navigatorId = b.navigator_id ? await activeUserOfRole(b.navigator_id, "NAVIGATOR") : null;
    if (b.navigator_id && !navigatorId) return res.status(400).json({ code: "INVALID_NAVIGATOR", message: "Select an active patient navigator" });

    client = await pool.connect();
    await client.query("BEGIN");
    // Serialises referral creation per patient so two clicks cannot create two open referrals
    await client.query("SELECT id FROM patients WHERE id=$1 FOR UPDATE", [patientId]);
    const dup = await client.query(
      "SELECT id FROM referrals WHERE patient_id=$1 AND LOWER(hospital_name)=LOWER($2) AND LOWER(specialty)=LOWER($3) AND status NOT IN ('COMPLETED','CLOSED')",
      [patientId, b.hospital_name, b.specialty]);
    if (dup.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(409).json({ code: "DUPLICATE_REFERRAL", referral_id: dup.rows[0].id, message: "This patient already has an open referral to this hospital and specialty" });
    }
    const r = await client.query(
      `INSERT INTO referrals (patient_id,screening_id,medical_officer_id,specialist_id,navigator_id,hospital_name,specialty,reason,priority,referral_date,due_by,patient_release_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::date,CURRENT_DATE),COALESCE($10::date,CURRENT_DATE)+$11::int,'UNDER_REVIEW') RETURNING *`,
      [patientId, screeningId, req.user.id, specialistId, navigatorId, b.hospital_name, b.specialty, b.reason, b.priority, b.referral_date || null, SLA_DAYS[b.priority]]);
    if (screeningId) await client.query("UPDATE screenings SET status='REFERRED', updated_at=NOW() WHERE id=$1", [screeningId]);
    // Contact task for the patient navigator (assigned when the Medical Officer chose one, otherwise in the unassigned queue)
    await client.query("INSERT INTO navigation_tasks (patient_id,referral_id,navigator_id,task_type,due_date,notes) VALUES ($1,$2,$3,'CONTACT',CURRENT_DATE+2,'Inform patient about referral')",
      [patientId, r.rows[0].id, navigatorId]);
    await auditInTransaction(client, req, "REFERRAL_CREATED", "referrals", r.rows[0].id, { status: "CREATED", priority: b.priority });
    await client.query("COMMIT");
    res.status(201).json(r.rows[0]);
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(function () {});
    next(err);
  } finally {
    if (client) client.release();
  }
}

// POST /api/referrals/:id/assign-navigator { navigator_id } (Medical Officer)
// All open follow-up tasks of the referral move to the new navigator.
async function assignNavigator(req, res, next) {
  let client;
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const navigatorId = await activeUserOfRole(req.body.navigator_id, "NAVIGATOR");
    if (!navigatorId) return res.status(400).json({ code: "INVALID_NAVIGATOR", message: "Select an active patient navigator" });
    client = await pool.connect();
    await client.query("BEGIN");
    const r = await client.query("UPDATE referrals SET navigator_id=$1, updated_at=NOW() WHERE id=$2 RETURNING *", [navigatorId, l.ref.id]);
    const moved = await client.query(
      `UPDATE navigation_tasks SET navigator_id=$1, updated_at=NOW() WHERE referral_id=$2 AND status IN ('OPEN','IN_PROGRESS')
       AND navigator_id IS DISTINCT FROM $1 RETURNING id`, [navigatorId, l.ref.id]);
    await auditInTransaction(client, req, "REFERRAL_NAVIGATOR_ASSIGNED", "referrals", l.ref.id,
       { navigator_from: l.ref.navigator_id || null, navigator_to: navigatorId, tasks_moved: moved.rows.length });
    await client.query("COMMIT");
    res.json(Object.assign({}, r.rows[0], { tasks_moved: moved.rows.length }));
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(function () {});
    next(err);
  } finally {
    if (client) client.release();
  }
}

// PUT /api/referrals/:id -> status / priority / specialist; COMPLETED only through /complete-assessment.
// Priority and specialist are clinical decisions of the Medical Officer; a navigator may only move a referral to ACCEPTED / IN_PROGRESS.
async function updateReferral(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const b = req.body, ref = l.ref;
    if (b.status === "COMPLETED" && !ref.assessment_completed_at) {
      return res.status(400).json({ code: "ASSESSMENT_REQUIRED", message: "A referral can be completed only after the specialist assessment is recorded" });
    }
    if (b.status && !["CREATED", "ACCEPTED", "IN_PROGRESS", "COMPLETED", "CLOSED"].includes(b.status)) return res.status(400).json({ message: "Invalid status" });
    if (b.status === "CLOSED" && req.user.role !== "MEDICAL_OFFICER") return res.status(403).json({ message: "You do not have permission for this action" });
    if (req.user.role === "NAVIGATOR" && b.status && b.status !== ref.status && !["ACCEPTED", "IN_PROGRESS"].includes(b.status)) {
      return res.status(403).json({ code: "CLINICAL_DECISION", message: "Only clinicians can make this change" });
    }
    if ((b.priority || b.specialist_id) && req.user.role !== "MEDICAL_OFFICER") {
      return res.status(403).json({ code: "CLINICAL_DECISION", message: "Only the Medical Officer can change priority or specialist" });
    }
    if ((b.specialist_assessment || b.recommendation) && !["SPECIALIST", "MEDICAL_OFFICER"].includes(req.user.role)) {
      return res.status(403).json({ message: "You do not have permission for this action" });
    }
    if (b.priority && !PRIORITIES.includes(b.priority)) return res.status(400).json({ message: "Invalid value entered" });
    if (b.specialist_id && !(await activeUserOfRole(b.specialist_id, "SPECIALIST"))) return res.status(400).json({ code: "INVALID_SPECIALIST", message: "Select an active specialist" });
    const assessmentChanged = (b.specialist_assessment !== undefined && b.specialist_assessment !== ref.specialist_assessment) ||
      (b.recommendation !== undefined && b.recommendation !== ref.recommendation);
    const reason = String(b.reason || "").trim();
    if (assessmentChanged && !reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for editing the clinical assessment" });
    const client = await pool.connect();
    let updated;
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT * FROM referrals WHERE id=$1 FOR UPDATE", [ref.id]);
      const current = locked.rows[0];
      if (!current) {
        await client.query("ROLLBACK");
        return denied(res, 404);
      }
      const revoke = assessmentChanged && !!current.patient_released_at;
      updated = await client.query(
        `UPDATE referrals SET status=COALESCE($1,status), specialist_assessment=COALESCE($2,specialist_assessment),
         recommendation=COALESCE($3,recommendation), specialist_id=COALESCE($4,specialist_id), priority=COALESCE($5,priority),
         patient_released_at=CASE WHEN $7 THEN NULL ELSE patient_released_at END,
         patient_released_by=CASE WHEN $7 THEN NULL ELSE patient_released_by END,
         patient_release_status=CASE WHEN $7 AND patient_released_at IS NOT NULL THEN 'RELEASE_REVOKED'
           WHEN $7 AND patient_approved_at IS NOT NULL THEN 'UPDATED_RESULT'
           WHEN $7 THEN 'UNDER_REVIEW' ELSE patient_release_status END,
         assessment_reason=CASE WHEN $7 THEN $8 ELSE assessment_reason END,
         patient_approved_at=CASE WHEN $7 THEN NULL ELSE patient_approved_at END,
         patient_approved_by=CASE WHEN $7 THEN NULL ELSE patient_approved_by END,
         patient_approval_reason=CASE WHEN $7 THEN NULL ELSE patient_approval_reason END,
         patient_release_revoked_at=CASE WHEN $7 AND patient_released_at IS NOT NULL THEN NOW() ELSE patient_release_revoked_at END,
         patient_release_revocation_reason=CASE WHEN $7 AND patient_released_at IS NOT NULL THEN $8 ELSE patient_release_revocation_reason END,
         updated_at=NOW() WHERE id=$6 RETURNING *`,
        [b.status || null, b.specialist_assessment === undefined ? null : b.specialist_assessment,
          b.recommendation === undefined ? null : b.recommendation, b.specialist_id || null, b.priority || null, ref.id,
          assessmentChanged, reason || null]);
      await auditInTransaction(client, req, revoke ? "RESULT_RELEASE_REVOKED" : "REFERRAL_UPDATED", "referrals", ref.id,
        { from: current.status, to: updated.rows[0].status, assessment_changed: assessmentChanged, release_revoked: revoke });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
    res.json(updated.rows[0]);
  } catch (err) { next(err); }
}

// POST /api/referrals/:id/confirm-hospital { hospital_reference? } -> hospital accepted the referral
async function confirmHospital(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const r = await query(
      `UPDATE referrals SET hospital_confirmed_at=NOW(), hospital_confirmed_by=$1, hospital_reference=COALESCE($2,hospital_reference),
       status=CASE WHEN status='CREATED' THEN 'ACCEPTED' ELSE status END, updated_at=NOW() WHERE id=$3 RETURNING *`,
      [req.user.id, req.body.hospital_reference ? String(req.body.hospital_reference).slice(0, 80) : null, l.ref.id]);
    await auditReq(req, "HOSPITAL_CONFIRMED", "referrals", l.ref.id, { from: l.ref.status, to: r.rows[0].status });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

// POST /api/referrals/:id/complete-assessment { specialist_assessment, recommendation } (assigned specialist or MO)
async function completeAssessment(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const assessment = String(req.body.specialist_assessment || l.ref.specialist_assessment || "").trim();
    if (!assessment) return res.status(400).json({ code: "ASSESSMENT_REQUIRED", message: "Enter the specialist assessment before completing" });
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for completing or updating the assessment" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT * FROM referrals WHERE id=$1 FOR UPDATE", [l.ref.id]);
      if (!locked.rows[0]) { await client.query("ROLLBACK"); return denied(res, 404); }
      const old = locked.rows[0];
      const changed = old.specialist_assessment !== assessment ||
        (req.body.recommendation !== undefined && old.recommendation !== req.body.recommendation);
      const revoke = changed && !!old.patient_released_at;
      const r = await client.query(
        `UPDATE referrals SET specialist_assessment=$1::text, recommendation=COALESCE($2::text,recommendation), assessment_completed_at=NOW(),
         assessment_completed_by=$3::integer, patient_released_at=CASE WHEN $5::boolean THEN NULL ELSE patient_released_at END,
         patient_released_by=CASE WHEN $5::boolean THEN NULL ELSE patient_released_by END,
         patient_release_status=CASE WHEN $5::boolean AND patient_released_at IS NOT NULL THEN 'RELEASE_REVOKED'
           WHEN $5::boolean AND patient_approved_at IS NOT NULL THEN 'UPDATED_RESULT' ELSE 'APPROVED' END,
         assessment_reason=$6::text,
         patient_approved_at=CASE WHEN $5::boolean AND (patient_released_at IS NOT NULL OR patient_approved_at IS NOT NULL) THEN NULL ELSE NOW() END,
         patient_approved_by=CASE WHEN $5::boolean AND (patient_released_at IS NOT NULL OR patient_approved_at IS NOT NULL) THEN NULL ELSE $3::integer END,
         patient_approval_reason=CASE WHEN $5::boolean AND (patient_released_at IS NOT NULL OR patient_approved_at IS NOT NULL) THEN NULL ELSE $6::text END,
         patient_release_revoked_at=CASE WHEN $5::boolean AND patient_released_at IS NOT NULL THEN NOW() ELSE patient_release_revoked_at END,
         patient_release_revocation_reason=CASE WHEN $5::boolean AND patient_released_at IS NOT NULL THEN $6::text ELSE patient_release_revocation_reason END,
         status='COMPLETED', updated_at=NOW() WHERE id=$4::integer RETURNING *`,
        [assessment, req.body.recommendation || null, req.user.id, old.id, changed, reason.slice(0, 2000)]);
      await auditInTransaction(client, req, revoke ? "RESULT_RELEASE_REVOKED" : "ASSESSMENT_COMPLETED", "referrals", old.id,
        { from: old.status, to: "COMPLETED", assessment_changed: changed, release_revoked: revoke });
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
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    if (!l.ref.assessment_completed_at || !l.ref.specialist_assessment) {
      return res.status(409).json({ code: "ASSESSMENT_REQUIRED", message: "Complete the specialist assessment before approving its result" });
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for approving this result" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query("SELECT id,patient_id,specialist_id,assessment_completed_at,specialist_assessment FROM referrals WHERE id=$1 FOR UPDATE", [l.ref.id]);
      const row = current.rows[0];
      if (!row || (req.user.role === "SPECIALIST" && row.specialist_id !== req.user.id) ||
          (req.user.role !== "SPECIALIST" && !(await canAccessPatient(req.user, row.patient_id)))) {
        await client.query("ROLLBACK");
        return denied(res, row ? 403 : 404);
      }
      if (!row.assessment_completed_at || !row.specialist_assessment) {
        await client.query("ROLLBACK");
        return res.status(409).json({ code: "ASSESSMENT_REQUIRED", message: "Complete the specialist assessment before approving its result" });
      }
      const updated = await client.query(
        "UPDATE referrals SET patient_release_status='APPROVED', patient_approved_at=NOW(), patient_approved_by=$2, patient_approval_reason=$3, updated_at=NOW() WHERE id=$1 RETURNING patient_release_status",
        [row.id, req.user.id, reason.slice(0, 2000)]);
      await auditInTransaction(client, req, "RESULT_APPROVED", "referrals", row.id, { status: updated.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

// POST /api/referrals/:id/escalate { note } -> flags an overdue/stuck referral to the Medical Officer
async function releaseToPatient(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    if (!l.ref.assessment_completed_at || l.ref.patient_release_status !== "APPROVED") {
      return res.status(409).json({ message: "Complete the specialist assessment before releasing it to the patient" });
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for releasing this result" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query(
        `UPDATE referrals SET patient_released_at=NOW(), patient_released_by=$2, patient_release_status='RELEASED_TO_PATIENT',
         patient_release_reason=$3, patient_release_revoked_at=NULL, patient_release_revocation_reason=NULL,
         updated_at=NOW() WHERE id=$1 AND assessment_completed_at IS NOT NULL RETURNING patient_released_at,patient_release_status`,
        [l.ref.id, req.user.id, reason.slice(0, 1000)]);
      if (!r.rows[0]) { await client.query("ROLLBACK"); return res.status(409).json({ message: "Complete the specialist assessment before releasing it to the patient" }); }
      await auditInTransaction(client, req, "RESULT_RELEASED", "referrals", l.ref.id, { status: r.rows[0].patient_release_status });
      await client.query("COMMIT");
      res.json(r.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(function () {});
      throw err;
    } finally { client.release(); }
  } catch (err) { next(err); }
}

async function escalateReferral(req, res, next) {
  try {
    const l = await loadReferral(req, req.params.id);
    if (!l.ref) return denied(res, l.status);
    const note = String(req.body.note || "").trim();
    if (!note) return res.status(400).json({ code: "NOTE_REQUIRED", message: "Add a note explaining the escalation" });
    const r = await query("UPDATE referrals SET escalated_at=NOW(), escalation_note=$1, updated_at=NOW() WHERE id=$2 RETURNING *", [note.slice(0, 1000), l.ref.id]);
    await auditReq(req, "ESCALATED", "referrals", l.ref.id, { overdue: l.ref.is_overdue });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

module.exports = { listReferrals, getReferral, createReferral, updateReferral, assignNavigator, confirmHospital, completeAssessment, approveResult, releaseToPatient, escalateReferral, SLA_DAYS };
