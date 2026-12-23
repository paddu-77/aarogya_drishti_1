const { query } = require("../config/db");
const { requireFields } = require("../utils/validate");
const { auditReq } = require("../utils/audit");
const { scopeSql, canAccessPatient } = require("../utils/access");

const ALL_SLOTS = ["09:00","09:30","10:00","10:30","11:00","11:30","12:00","14:00","14:30","15:00","15:30","16:00"];
const STATUSES = ["REQUESTED","CONFIRMED","COMPLETED","MISSED","CANCELLED","RESCHEDULED"];
const OPEN = ["REQUESTED","CONFIRMED","RESCHEDULED"];
const MISSED_REASONS = ["PATIENT_UNWELL","NO_TRANSPORT","COST","DISTANCE","WORK_OR_FAMILY","FEAR_OR_ANXIETY","FORGOT","NOT_INFORMED","HOSPITAL_CANCELLED","OTHER"];

function today() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

async function listAppointments(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT a.*, p.full_name, p.patient_code, p.mobile, u.full_name AS specialist_name FROM appointments a
      JOIN patients p ON p.id=a.patient_id LEFT JOIN users u ON u.id=a.specialist_id WHERE 1=1`;
    if (req.query.status) { params.push(req.query.status.split(",")); sql += " AND a.status = ANY($" + params.length + ")"; }
    if (req.user.role === "SPECIALIST") { params.push(req.user.id); sql += " AND a.specialist_id=$" + params.length; }
    else sql += scopeSql(req.user, params, "p");
    const r = await query(sql + " ORDER BY a.appointment_date, a.appointment_time", params);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/appointments/slots?hospital=..&date=..
async function availableSlots(req, res, next) {
  try {
    if (!req.query.hospital || !req.query.date) return res.status(400).json({ message: "hospital and date are required" });
    const r = await query("SELECT appointment_time FROM appointments WHERE hospital_name=$1 AND appointment_date=$2 AND status = ANY($3)",
      [req.query.hospital, req.query.date, OPEN]);
    const taken = r.rows.map(function (x) { return x.appointment_time; });
    res.json(ALL_SLOTS.filter(function (s) { return !taken.includes(s); }));
  } catch (err) { next(err); }
}

async function createAppointment(req, res, next) {
  try {
    const b = req.body;
    const error = requireFields(b, ["patient_id", "hospital_name", "appointment_date", "appointment_time"]);
    if (error) return res.status(400).json({ message: error });
    if (!ALL_SLOTS.includes(b.appointment_time)) return res.status(400).json({ message: "Invalid time slot" });
    if (String(b.appointment_date) < today()) return res.status(400).json({ code: "DATE_IN_PAST", message: "Date cannot be in the past" });
    if (!(await canAccessPatient(req.user, b.patient_id))) return res.status(404).json({ message: "Patient not found" });
    if (b.referral_id) {
      const ref = await query("SELECT 1 FROM referrals WHERE id=$1 AND patient_id=$2", [parseInt(b.referral_id, 10) || 0, b.patient_id]);
      if (!ref.rows[0]) return res.status(400).json({ code: "REFERRAL_MISMATCH", message: "The referral does not belong to this patient" });
    }
    const r = await query(
      "INSERT INTO appointments (referral_id,patient_id,specialist_id,hospital_name,appointment_date,appointment_time,mode,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [b.referral_id || null, b.patient_id, b.specialist_id || null, b.hospital_name, b.appointment_date, b.appointment_time, b.mode === "VIDEO" ? "VIDEO" : "IN_PERSON", b.notes || null]);
    await auditReq(req, "CREATE", "appointments", r.rows[0].id, { to: "REQUESTED" });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

// PUT /api/appointments/:id
//   { appointment_date, appointment_time }          -> reschedule (open appointments only, future date)
//   { status: "CONFIRMED" }                          -> confirm
//   { status: "COMPLETED" }                          -> patient attended
//   { status: "MISSED", missed_reason, missed_note } -> did not attend (reason required) + navigator follow-up task
//   { status: "CANCELLED", cancel_reason }           -> cancel (reason required)
async function updateAppointment(req, res, next) {
  try {
    const b = req.body;
    const cur = await query("SELECT * FROM appointments WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
    const appt = cur.rows[0];
    if (!appt) return res.status(404).json({ message: "Appointment not found" });
    if (req.user.role === "SPECIALIST" ? appt.specialist_id !== req.user.id && !(await canAccessPatient(req.user, appt.patient_id))
                                       : !(await canAccessPatient(req.user, appt.patient_id))) {
      return res.status(404).json({ message: "Appointment not found" });
    }
    let r;
    if (b.appointment_date && b.appointment_time) {
      if (!OPEN.includes(appt.status)) return res.status(400).json({ code: "NOT_OPEN", message: "Only open appointments can be rescheduled" });
      if (!ALL_SLOTS.includes(b.appointment_time)) return res.status(400).json({ message: "Invalid time slot" });
      if (String(b.appointment_date) < today()) return res.status(400).json({ code: "DATE_IN_PAST", message: "Date cannot be in the past" });
      r = await query("UPDATE appointments SET appointment_date=$1, appointment_time=$2, status='RESCHEDULED', updated_at=NOW() WHERE id=$3 RETURNING *",
        [b.appointment_date, b.appointment_time, appt.id]);
    } else {
      if (!STATUSES.includes(b.status)) return res.status(400).json({ message: "Invalid status" });
      if (!OPEN.includes(appt.status) && b.status !== appt.status) return res.status(400).json({ code: "NOT_OPEN", message: "This appointment is already closed" });
      if (b.status === "MISSED" && !MISSED_REASONS.includes(b.missed_reason)) return res.status(400).json({ code: "MISSED_REASON_REQUIRED", message: "Select why the appointment was missed" });
      if (b.status === "CANCELLED" && !String(b.cancel_reason || "").trim()) return res.status(400).json({ code: "CANCEL_REASON_REQUIRED", message: "Enter a reason for cancelling" });
      const attendance = b.status === "COMPLETED" || b.status === "MISSED";
      r = await query(
        `UPDATE appointments SET status=$1, notes=COALESCE($2,notes), missed_reason=COALESCE($3,missed_reason), missed_note=COALESCE($4,missed_note),
         cancel_reason=COALESCE($5,cancel_reason), attendance_marked_at=CASE WHEN $6 THEN NOW() ELSE attendance_marked_at END,
         attendance_marked_by=CASE WHEN $6 THEN $7::int ELSE attendance_marked_by END, updated_at=NOW() WHERE id=$8 RETURNING *`,
        [b.status, b.notes || null, b.status === "MISSED" ? b.missed_reason : null, b.missed_note || null,
          b.status === "CANCELLED" ? String(b.cancel_reason).slice(0, 500) : null, attendance, req.user.id, appt.id]);
      // Missed appointment -> navigator follow-up task with the reason
      if (b.status === "MISSED") {
        await query("INSERT INTO navigation_tasks (patient_id,referral_id,task_type,due_date,notes,missed_reason) VALUES ($1,$2,'CONTACT',CURRENT_DATE+1,'Missed appointment - contact patient',$3)",
          [appt.patient_id, appt.referral_id, b.missed_reason]);
      }
    }
    await auditReq(req, "UPDATE", "appointments", appt.id, { from: appt.status, to: r.rows[0].status, reason: b.missed_reason || undefined });
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}
module.exports = { listAppointments, availableSlots, createAppointment, updateAppointment, ALL_SLOTS, MISSED_REASONS };
