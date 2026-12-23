// Diagnosis categories and treatment linkage. Kept separate from AI results and from screening reviews.
// Categories (increasing certainty):
//   SCREEN_POSITIVE               - abnormality found at screening (clinical examination and/or AI flag) - MO or specialist
//   CLINICAL_SUSPICION            - clinician suspects a potentially malignant / malignant lesion          - MO or specialist
//   CLINICIAN_ASSESSED_PRECANCER  - specialist assessment of an oral potentially malignant disorder        - specialist or MO
//   PATHOLOGY_CONFIRMED_MALIGNANCY / NO_MALIGNANCY_ON_PATHOLOGY - only with a received pathology report    - specialist or MO
// All entries are simulated in this hackathon build (is_simulated = true) and are append-only.
const { query } = require("../config/db");
const { auditReq } = require("../utils/audit");
const { canAccessPatient } = require("../utils/access");

const CATEGORIES = ["SCREEN_POSITIVE", "CLINICAL_SUSPICION", "CLINICIAN_ASSESSED_PRECANCER", "PATHOLOGY_CONFIRMED_MALIGNANCY", "NO_MALIGNANCY_ON_PATHOLOGY"];
const PATHOLOGY = ["PATHOLOGY_CONFIRMED_MALIGNANCY", "NO_MALIGNANCY_ON_PATHOLOGY"];
const TREATMENT_STATUSES = ["PLANNED", "REFERRED_FOR_TREATMENT", "STARTED", "COMPLETED", "DECLINED", "LOST_TO_FOLLOW_UP"];

async function addDiagnosis(req, res, next) {
  try {
    const b = req.body;
    if (!CATEGORIES.includes(b.category)) return res.status(400).json({ code: "INVALID_CATEGORY", message: "Select a diagnosis category" });
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    if (PATHOLOGY.includes(b.category)) {
      const inv = await query("SELECT * FROM investigations WHERE id=$1 AND patient_id=$2", [parseInt(b.investigation_id, 10) || 0, b.patient_id]);
      const i = inv.rows[0];
      if (!i || !["REPORT_RECEIVED", "CLINICIAN_REVIEWED"].includes(i.status) || !(i.report_file || i.report_summary)) {
        return res.status(400).json({ code: "PATHOLOGY_REPORT_REQUIRED", message: "A pathology result can only be recorded against an investigation with a received report" });
      }
    }
    const r = await query(
      `INSERT INTO diagnoses (patient_id, referral_id, investigation_id, category, summary, is_simulated, entered_by, entered_role)
       VALUES ($1,$2,$3,$4,$5,TRUE,$6,$7) RETURNING *`,
      [b.patient_id, b.referral_id || null, b.investigation_id || null, b.category, b.summary ? String(b.summary).slice(0, 2000) : null, req.user.id, req.user.role]);
    await auditReq(req, "DIAGNOSIS", "patients", Number(b.patient_id), { category: b.category, diagnosis_id: r.rows[0].id });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

async function listOutcomes(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.query.patient_id))) return res.status(404).json({ message: "Patient not found" });
    const [d, t] = await Promise.all([
      query("SELECT d.*, u.full_name AS entered_by_name FROM diagnoses d LEFT JOIN users u ON u.id=d.entered_by WHERE d.patient_id=$1 ORDER BY d.created_at DESC", [req.query.patient_id]),
      query("SELECT t.*, u.full_name AS updated_by_name FROM treatments t LEFT JOIN users u ON u.id=t.updated_by WHERE t.patient_id=$1 ORDER BY t.updated_at DESC", [req.query.patient_id]),
    ]);
    res.json({ diagnoses: d.rows, treatments: t.rows });
  } catch (err) { next(err); }
}

// After-treatment follow-up: a navigator reminder task is created for next_followup_date
async function followUpTask(t) {
  if (!t.next_followup_date) return;
  await query("INSERT INTO navigation_tasks (patient_id, referral_id, task_type, due_date, notes) VALUES ($1,$2,'REMINDER',$3,'Follow-up after treatment')",
    [t.patient_id, t.referral_id, t.next_followup_date]);
}

async function addTreatment(req, res, next) {
  try {
    const b = req.body;
    if (!TREATMENT_STATUSES.includes(b.status)) return res.status(400).json({ code: "INVALID_STATUS", message: "Invalid status" });
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    const r = await query(
      `INSERT INTO treatments (patient_id, referral_id, diagnosis_id, status, facility, started_on, completed_on, next_followup_date, notes, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [b.patient_id, b.referral_id || null, b.diagnosis_id || null, b.status, b.facility || null, b.started_on || null, b.completed_on || null,
        b.next_followup_date || null, b.notes || null, req.user.id]);
    await followUpTask(r.rows[0]);
    await auditReq(req, "CREATE", "treatments", r.rows[0].id, { to: b.status });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

async function updateTreatment(req, res, next) {
  try {
    const b = req.body;
    const cur = await query("SELECT * FROM treatments WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
    const t = cur.rows[0];
    if (!t || !(await canAccessPatient(req.user, t.patient_id))) return res.status(404).json({ message: "Treatment record not found" });
    if (b.status && !TREATMENT_STATUSES.includes(b.status)) return res.status(400).json({ code: "INVALID_STATUS", message: "Invalid status" });
    const r = await query(
      `UPDATE treatments SET status=COALESCE($1,status), facility=COALESCE($2,facility), started_on=COALESCE($3::date,started_on),
       completed_on=COALESCE($4::date,completed_on), next_followup_date=COALESCE($5::date,next_followup_date), notes=COALESCE($6,notes),
       updated_by=$7, updated_at=NOW() WHERE id=$8 RETURNING *`,
      [b.status || null, b.facility || null, b.started_on || null, b.completed_on || null, b.next_followup_date || null, b.notes || null, req.user.id, t.id]);
    if (b.next_followup_date && b.next_followup_date !== String(t.next_followup_date || "").slice(0, 10)) await followUpTask(r.rows[0]);
    await auditReq(req, "UPDATE", "treatments", t.id, { from: t.status, to: r.rows[0].status });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

module.exports = { addDiagnosis, listOutcomes, addTreatment, updateTreatment, CATEGORIES, TREATMENT_STATUSES };
