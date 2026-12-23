const { query } = require("../config/db");
const { auditReq } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");

const TASK_TYPES = ["CONTACT", "TRANSPORT", "REMINDER", "INVESTIGATION", "TREATMENT_LINKAGE"];
const STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "UNREACHABLE", "LOST_CONTACT"];
const CHANNELS = ["PHONE", "HOME_VISIT", "SMS"];
const OUTCOMES = ["REACHED", "NO_ANSWER", "WRONG_NUMBER", "SWITCHED_OFF", "REFUSED", "RESCHEDULED"];
// After this many consecutive unsuccessful attempts the task is marked LOST_CONTACT
const LOST_AFTER = Number(process.env.LOST_CONTACT_AFTER_ATTEMPTS || 3);

const TASK_SELECT = `SELECT t.*, p.full_name, p.patient_code, p.mobile, p.village, r.hospital_name, r.status AS referral_status,
  u.full_name AS navigator_name,
  (t.due_date < CURRENT_DATE AND t.status IN ('OPEN','IN_PROGRESS')) AS is_overdue,
  (SELECT row_to_json(x) FROM (SELECT ca.outcome, ca.channel, ca.created_at FROM contact_attempts ca WHERE ca.task_id=t.id ORDER BY ca.created_at DESC LIMIT 1) x) AS last_attempt
  FROM navigation_tasks t JOIN patients p ON p.id=t.patient_id LEFT JOIN referrals r ON r.id=t.referral_id LEFT JOIN users u ON u.id=t.navigator_id`;

// GET /api/navigation?status=&queue=mine|unassigned|overdue|escalated|lost
async function listTasks(req, res, next) {
  try {
    const params = [];
    let sql = TASK_SELECT + " WHERE 1=1";
    if (req.query.status) { params.push(req.query.status); sql += " AND t.status=$" + params.length; }
    const q = req.query.queue;
    if (q === "mine") { params.push(req.user.id); sql += " AND t.navigator_id=$" + params.length; }
    if (q === "unassigned") sql += " AND t.navigator_id IS NULL";
    if (q === "overdue") sql += " AND t.due_date < CURRENT_DATE AND t.status IN ('OPEN','IN_PROGRESS')";
    if (q === "escalated") sql += " AND t.escalated_at IS NOT NULL AND t.status NOT IN ('DONE')";
    if (q === "lost") sql += " AND t.status='LOST_CONTACT'";
    sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY t.status IN ('DONE','LOST_CONTACT','UNREACHABLE'), t.due_date NULLS LAST", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// Read-only Health Worker task list; PHC scope is enforced by scopeSql.
async function listHealthWorkerTasks(req, res, next) {
  try {
    const params = [];
    const scope = scopeSql(req.user, params, "p");
    const r = await query(TASK_SELECT + " WHERE 1=1" + scope +
      " ORDER BY t.status IN ('DONE','LOST_CONTACT','UNREACHABLE'), t.due_date NULLS LAST", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/navigation/queues -> counts + lists for the navigator dashboard (scoped to the user's patients)
async function queues(req, res, next) {
  try {
    const params = [];
    const scope = scopeSql(req.user, params, "p");
    const run = function (sql) { return query(sql, params); };
    const [pendingAssessment, pendingInvestigation, overdueReferrals, missed, lost, treatment] = await Promise.all([
      run(`SELECT r.id, r.patient_id, p.full_name, p.patient_code, r.hospital_name, r.status, r.due_by, r.priority FROM referrals r JOIN patients p ON p.id=r.patient_id
           WHERE r.status IN ('CREATED','ACCEPTED','IN_PROGRESS') AND r.assessment_completed_at IS NULL ${scope} ORDER BY r.due_by`),
      run(`SELECT i.id, i.patient_id, p.full_name, p.patient_code, i.investigation_type, i.status, i.updated_at FROM investigations i JOIN patients p ON p.id=i.patient_id
           WHERE i.status NOT IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED') ${scope} ORDER BY i.updated_at`),
      run(`SELECT r.id, r.patient_id, p.full_name, p.patient_code, r.hospital_name, r.due_by, r.priority, r.escalated_at FROM referrals r JOIN patients p ON p.id=r.patient_id
           WHERE r.due_by < CURRENT_DATE AND r.status NOT IN ('COMPLETED','CLOSED') AND r.assessment_completed_at IS NULL ${scope} ORDER BY r.due_by`),
      run(`SELECT a.id, a.patient_id, p.full_name, p.patient_code, a.hospital_name, a.appointment_date, a.missed_reason FROM appointments a JOIN patients p ON p.id=a.patient_id
           WHERE a.status='MISSED' AND NOT EXISTS (SELECT 1 FROM appointments b WHERE b.patient_id=a.patient_id AND b.created_at > a.updated_at AND b.status IN ('REQUESTED','CONFIRMED','RESCHEDULED','COMPLETED')) ${scope}
           ORDER BY a.appointment_date DESC`),
      run(`SELECT t.id, t.patient_id, p.full_name, p.patient_code, t.lost_contact_at, t.contact_attempts FROM navigation_tasks t JOIN patients p ON p.id=t.patient_id
           WHERE t.status='LOST_CONTACT' ${scope} ORDER BY t.lost_contact_at DESC`),
      run(`SELECT DISTINCT ON (d.patient_id) d.patient_id, p.full_name, p.patient_code, d.category, d.created_at FROM diagnoses d JOIN patients p ON p.id=d.patient_id
           WHERE d.category IN ('CLINICIAN_ASSESSED_PRECANCER','PATHOLOGY_CONFIRMED_MALIGNANCY')
           AND NOT EXISTS (SELECT 1 FROM treatments t WHERE t.patient_id=d.patient_id AND t.status IN ('STARTED','COMPLETED')) ${scope}
           ORDER BY d.patient_id, d.created_at DESC`),
    ]);
    res.json({ pending_assessment: pendingAssessment.rows, pending_investigation: pendingInvestigation.rows, overdue_referrals: overdueReferrals.rows,
      missed_appointments: missed.rows, lost_contact: lost.rows, treatment_not_started: treatment.rows });
  } catch (err) { next(err); }
}

async function loadTask(req, id) {
  const r = await query("SELECT * FROM navigation_tasks WHERE id=$1", [parseInt(id, 10) || 0]);
  const t = r.rows[0];
  if (!t || !(await canAccessPatient(req.user, t.patient_id))) return null;
  return t;
}

// Like loadTask, but a navigator may change only tasks assigned to them or still unassigned
async function loadTaskForChange(req, res, id) {
  const t = await loadTask(req, id);
  if (!t) { res.status(404).json({ message: "Task not found" }); return null; }
  if (req.user.role === "NAVIGATOR" && t.navigator_id && t.navigator_id !== req.user.id) {
    res.status(403).json({ code: "NOT_ASSIGNED", message: "This task is assigned to another navigator" });
    return null;
  }
  return t;
}

function isFutureOrToday(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const d = new Date(value + "T00:00:00");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return !isNaN(d) && d >= today;
}

// GET /api/navigation/patients -> patients the navigator is responsible for (MO: patients with open follow-up)
async function listPatients(req, res, next) {
  try {
    const params = [];
    let who;
    if (req.user.role === "NAVIGATOR") {
      params.push(req.user.id);
      who = "(EXISTS (SELECT 1 FROM navigation_tasks a WHERE a.patient_id=p.id AND a.navigator_id=$1) OR EXISTS (SELECT 1 FROM referrals rn WHERE rn.patient_id=p.id AND rn.navigator_id=$1))";
    } else {
      who = "EXISTS (SELECT 1 FROM navigation_tasks a WHERE a.patient_id=p.id AND a.status IN ('OPEN','IN_PROGRESS'))";
    }
    const r = await query(
      `SELECT p.id, p.full_name, p.patient_code, p.village, p.mobile, p.phc,
         COUNT(t.id) FILTER (WHERE t.status IN ('OPEN','IN_PROGRESS'))::int AS open_tasks,
         MIN(t.due_date) FILTER (WHERE t.status IN ('OPEN','IN_PROGRESS')) AS next_followup,
         COALESCE(BOOL_OR(t.due_date < CURRENT_DATE AND t.status IN ('OPEN','IN_PROGRESS')), FALSE) AS has_overdue,
         COALESCE(BOOL_OR(t.status='LOST_CONTACT'), FALSE) AS lost_contact,
         (SELECT row_to_json(x) FROM (SELECT r.id, r.hospital_name, r.status, r.priority FROM referrals r WHERE r.patient_id=p.id ORDER BY r.created_at DESC LIMIT 1) x) AS latest_referral,
         (SELECT MIN(ap.appointment_date) FROM appointments ap WHERE ap.patient_id=p.id AND ap.status IN ('REQUESTED','CONFIRMED','RESCHEDULED') AND ap.appointment_date >= CURRENT_DATE) AS next_appointment
       FROM patients p LEFT JOIN navigation_tasks t ON t.patient_id=p.id
       WHERE p.is_active AND ${who}
       GROUP BY p.id ORDER BY has_overdue DESC, next_followup NULLS LAST, p.full_name`, params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/navigation/patients/:patientId/history -> complete follow-up history of one patient (read only)
async function patientHistory(req, res, next) {
  try {
    const patientId = parseInt(req.params.patientId, 10) || 0;
    if (!(await canAccessPatient(req.user, patientId))) return res.status(404).json({ message: "Patient not found" });
    const [tasks, attempts, reminders, appointments, referrals, investigations, treatments] = await Promise.all([
      query(`SELECT t.id, t.task_type, t.status, t.due_date, t.notes, t.missed_reason, t.transport_required, t.transport_arranged, t.escalated_at,
               t.created_at, t.updated_at, u.full_name AS navigator_name FROM navigation_tasks t LEFT JOIN users u ON u.id=t.navigator_id
             WHERE t.patient_id=$1 ORDER BY t.created_at DESC`, [patientId]),
      query(`SELECT ca.id, ca.task_id, ca.channel, ca.outcome, ca.notes, ca.created_at, u.full_name AS attempted_by_name
             FROM contact_attempts ca LEFT JOIN users u ON u.id=ca.attempted_by WHERE ca.patient_id=$1 ORDER BY ca.created_at DESC`, [patientId]),
      query("SELECT id, channel, language, status, created_at FROM reminders WHERE patient_id=$1 ORDER BY created_at DESC", [patientId]),
      query(`SELECT id, referral_id, hospital_name, appointment_date, appointment_time, mode, status, missed_reason
             FROM appointments WHERE patient_id=$1 ORDER BY appointment_date DESC`, [patientId]),
      query(`SELECT r.id, r.hospital_name, r.specialty, r.priority, r.status, r.due_by, r.assessment_completed_at, nv.full_name AS navigator_name
             FROM referrals r LEFT JOIN users nv ON nv.id=r.navigator_id WHERE r.patient_id=$1 ORDER BY r.created_at DESC`, [patientId]),
      query("SELECT id, investigation_type, status, updated_at FROM investigations WHERE patient_id=$1 ORDER BY updated_at DESC", [patientId]),
      query("SELECT id, status, facility, started_on, next_followup_date, updated_at FROM treatments WHERE patient_id=$1 ORDER BY updated_at DESC", [patientId]),
    ]);
    await auditReq(req, "VIEW", "patients", patientId, { view: "follow_up_history" });
    res.json({ tasks: tasks.rows, attempts: attempts.rows, reminders: reminders.rows, appointments: appointments.rows,
      referrals: referrals.rows, investigations: investigations.rows, treatments: treatments.rows });
  } catch (err) { next(err); }
}

async function createTask(req, res, next) {
  try {
    const b = req.body;
    if (!b.patient_id || !TASK_TYPES.includes(b.task_type)) return res.status(400).json({ message: "patient_id and task_type are required" });
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    if (b.due_date && !isFutureOrToday(b.due_date)) return res.status(400).json({ code: "INVALID_FOLLOWUP_DATE", message: "The follow-up date must be today or later" });
    if (req.user.role !== "NAVIGATOR" && b.navigator_id) {
      const nv = await query("SELECT 1 FROM users WHERE id=$1 AND role='NAVIGATOR' AND is_active", [parseInt(b.navigator_id, 10) || 0]);
      if (!nv.rows[0]) return res.status(400).json({ code: "INVALID_NAVIGATOR", message: "Select an active patient navigator" });
    }
    if (b.referral_id) {
      const ref = await query("SELECT 1 FROM referrals WHERE id=$1 AND patient_id=$2", [parseInt(b.referral_id, 10) || 0, b.patient_id]);
      if (!ref.rows[0]) return res.status(400).json({ code: "REFERRAL_MISMATCH", message: "The referral does not belong to this patient" });
    }
    const r = await query(
      "INSERT INTO navigation_tasks (patient_id,referral_id,navigator_id,task_type,due_date,notes,transport_required) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [b.patient_id, b.referral_id || null, req.user.role === "NAVIGATOR" ? req.user.id : b.navigator_id || null, b.task_type, b.due_date || null, b.notes || null,
        b.task_type === "TRANSPORT" || !!b.transport_required]);
    await auditReq(req, "CREATE", "navigation_tasks", r.rows[0].id, { to: "OPEN" });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

// PUT /api/navigation/:id { status, notes, add_attempt, transport_required, transport_arranged, missed_reason, due_date }
// due_date is the next follow-up date (today or later)
async function updateTask(req, res, next) {
  try {
    const b = req.body;
    const t = await loadTaskForChange(req, res, req.params.id);
    if (!t) return;
    if (b.status && !STATUSES.includes(b.status)) return res.status(400).json({ message: "Invalid status" });
    if (b.due_date && !isFutureOrToday(b.due_date)) return res.status(400).json({ code: "INVALID_FOLLOWUP_DATE", message: "The follow-up date must be today or later" });
    const r = await query(
      `UPDATE navigation_tasks SET status=COALESCE($1::varchar,status), notes=COALESCE($2,notes), contact_attempts=contact_attempts + $3,
       navigator_id=COALESCE(navigator_id,$4), transport_required=COALESCE($5,transport_required), transport_arranged=COALESCE($6,transport_arranged),
       missed_reason=COALESCE($7,missed_reason), lost_contact_at=CASE WHEN $1::varchar='LOST_CONTACT' THEN NOW() ELSE lost_contact_at END,
       due_date=COALESCE($9::date,due_date), updated_at=NOW()
       WHERE id=$8 RETURNING *`,
      [b.status || null, b.notes || null, b.add_attempt ? 1 : 0, req.user.role === "NAVIGATOR" ? req.user.id : null,
        typeof b.transport_required === "boolean" ? b.transport_required : null, typeof b.transport_arranged === "boolean" ? b.transport_arranged : null,
        b.missed_reason || null, t.id, b.due_date || null]);
    await auditReq(req, "UPDATE", "navigation_tasks", t.id, { from: t.status, to: r.rows[0].status, due_date: b.due_date || undefined });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

// POST /api/navigation/:id/claim -> navigator takes an unassigned task into their own queue
async function claimTask(req, res, next) {
  try {
    const t = await loadTask(req, req.params.id);
    if (!t) return res.status(404).json({ message: "Task not found" });
    if (t.navigator_id && t.navigator_id !== req.user.id) return res.status(409).json({ code: "ALREADY_ASSIGNED", message: "This task is already assigned to another navigator" });
    const r = await query("UPDATE navigation_tasks SET navigator_id=$1, updated_at=NOW() WHERE id=$2 RETURNING *", [req.user.id, t.id]);
    // A referral without a responsible navigator is taken on by the navigator who claims its first task
    if (t.referral_id) await query("UPDATE referrals SET navigator_id=$1, updated_at=NOW() WHERE id=$2 AND navigator_id IS NULL", [req.user.id, t.referral_id]);
    await auditReq(req, "ASSIGN", "navigation_tasks", t.id, { navigator_id: req.user.id });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

// POST /api/navigation/:id/attempts { channel, outcome, notes } -> append-only history; auto LOST_CONTACT after repeated failures
async function addAttempt(req, res, next) {
  try {
    const b = req.body;
    const t = await loadTaskForChange(req, res, req.params.id);
    if (!t) return;
    if (!CHANNELS.includes(b.channel) || !OUTCOMES.includes(b.outcome)) return res.status(400).json({ code: "INVALID_ATTEMPT", message: "Select how you contacted the patient and the result" });
    await query("INSERT INTO contact_attempts (task_id, patient_id, attempted_by, channel, outcome, notes) VALUES ($1,$2,$3,$4,$5,$6)",
      [t.id, t.patient_id, req.user.id, b.channel, b.outcome, b.notes ? String(b.notes).slice(0, 1000) : null]);
    const recent = await query("SELECT outcome FROM contact_attempts WHERE task_id=$1 ORDER BY created_at DESC, id DESC LIMIT $2", [t.id, LOST_AFTER]);
    const failed = recent.rows.length >= LOST_AFTER && recent.rows.every(function (x) { return ["NO_ANSWER", "WRONG_NUMBER", "SWITCHED_OFF"].includes(x.outcome); });
    const newStatus = failed ? "LOST_CONTACT" : b.outcome === "REACHED" || b.outcome === "RESCHEDULED" ? "IN_PROGRESS" : t.status === "OPEN" ? "IN_PROGRESS" : t.status;
    const r = await query(
      `UPDATE navigation_tasks SET contact_attempts=contact_attempts+1, status=$1::varchar, navigator_id=COALESCE(navigator_id,$2),
       lost_contact_at=CASE WHEN $1::varchar='LOST_CONTACT' THEN NOW() ELSE lost_contact_at END, updated_at=NOW() WHERE id=$3 RETURNING *`,
      [newStatus, req.user.role === "NAVIGATOR" ? req.user.id : null, t.id]);
    await auditReq(req, "CONTACT_ATTEMPT", "navigation_tasks", t.id, { outcome: b.outcome, from: t.status, to: newStatus });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

async function listAttempts(req, res, next) {
  try {
    const t = await loadTask(req, req.params.id);
    if (!t) return res.status(404).json({ message: "Task not found" });
    const r = await query("SELECT ca.*, u.full_name AS attempted_by_name FROM contact_attempts ca LEFT JOIN users u ON u.id=ca.attempted_by WHERE ca.task_id=$1 ORDER BY ca.created_at DESC", [t.id]);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// POST /api/navigation/:id/escalate { note } -> raises the task (and its referral) to the Medical Officer
async function escalateTask(req, res, next) {
  try {
    const t = await loadTaskForChange(req, res, req.params.id);
    if (!t) return;
    const note = String(req.body.note || "").trim();
    if (!note) return res.status(400).json({ code: "NOTE_REQUIRED", message: "Add a note explaining the escalation" });
    const r = await query("UPDATE navigation_tasks SET escalated_at=NOW(), escalation_note=$1, updated_at=NOW() WHERE id=$2 RETURNING *", [note.slice(0, 1000), t.id]);
    if (t.referral_id) await query("UPDATE referrals SET escalated_at=NOW(), escalation_note=$1, updated_at=NOW() WHERE id=$2", [note.slice(0, 1000), t.referral_id]);
    await auditReq(req, "ESCALATED", "navigation_tasks", t.id, { referral_id: t.referral_id });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

module.exports = { listTasks, listHealthWorkerTasks, queues, createTask, updateTask, claimTask, addAttempt, listAttempts, escalateTask, listPatients, patientHistory };
