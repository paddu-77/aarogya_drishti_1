// Appointment / follow-up reminders in English or Telugu.
// Texts are deliberately non-sensitive: no diagnosis, test name or "cancer" wording, because phones are often shared.
const { query } = require("../config/db");
const { canAccessPatient } = require("../utils/access");
const { auditReq } = require("../utils/audit");
const sms = require("../services/smsService");

const TEMPLATES = {
  APPOINTMENT: {
    en: "Aarogya Drishti reminder: you have a health appointment on {date} at {time} at {hospital}. Please attend. For help call 104.",
    te: "ఆరోగ్య దృష్టి గుర్తు: మీకు {date} న {time} కి {hospital} లో ఆరోగ్య అపాయింట్‌మెంట్ ఉంది. దయచేసి హాజరు కండి. సహాయం కోసం 104 కి కాల్ చేయండి.",
  },
  FOLLOW_UP: {
    en: "Aarogya Drishti reminder: please contact your health worker or PHC about your follow-up visit. For help call 104.",
    te: "ఆరోగ్య దృష్టి గుర్తు: మీ ఫాలో-అప్ సందర్శన గురించి దయచేసి మీ ఆరోగ్య కార్యకర్తను లేదా PHCని సంప్రదించండి. సహాయం కోసం 104 కి కాల్ చేయండి.",
  },
};

function render(kind, language, appt) {
  let text = TEMPLATES[kind][language];
  if (appt) {
    const d = new Date(appt.appointment_date);
    const date = String(d.getDate()).padStart(2, "0") + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + d.getFullYear();
    text = text.split("{date}").join(date).split("{time}").join(appt.appointment_time).split("{hospital}").join(appt.hospital_name);
  }
  return text;
}

async function loadContext(body) {
  let appt = null;
  if (body.appointment_id) {
    const r = await query("SELECT * FROM appointments WHERE id=$1", [parseInt(body.appointment_id, 10) || 0]);
    appt = r.rows[0] || null;
    if (!appt) return { error: "Appointment not found" };
  }
  const patientId = appt ? appt.patient_id : parseInt(body.patient_id, 10);
  return { appt: appt, patientId: patientId, kind: appt ? "APPOINTMENT" : "FOLLOW_UP" };
}

// GET /api/reminders/preview?appointment_id=|patient_id=&language=te
async function preview(req, res, next) {
  try {
    const ctx = await loadContext(req.query);
    if (ctx.error || !(await canAccessPatient(req.user, ctx.patientId))) return res.status(404).json({ message: "Patient not found" });
    const language = req.query.language === "te" ? "te" : "en";
    res.json({ kind: ctx.kind, language: language, message: render(ctx.kind, language, ctx.appt) });
  } catch (err) { next(err); }
}

// POST /api/reminders { appointment_id | patient_id, task_id?, referral_id?, channel: SMS|PHONE_CALL|IN_PERSON, language }
// SMS is sent only if an SMS provider supports free text (Twilio); otherwise it is stored as FAILED with the reason.
// PHONE_CALL / IN_PERSON record that the navigator delivered the reminder personally.
async function sendReminder(req, res, next) {
  try {
    const b = req.body;
    const ctx = await loadContext(b);
    if (ctx.error || !(await canAccessPatient(req.user, ctx.patientId))) return res.status(404).json({ message: "Patient not found" });
    if (!["SMS", "PHONE_CALL", "IN_PERSON"].includes(b.channel)) return res.status(400).json({ code: "INVALID_CHANNEL", message: "Select a reminder channel" });
    const language = b.language === "te" ? "te" : "en";
    const message = render(ctx.kind, language, ctx.appt);
    let status = "RECORDED", note = null;
    if (b.channel === "SMS") {
      const p = await query("SELECT mobile FROM patients WHERE id=$1", [ctx.patientId]);
      const sent = await sms.sendText(p.rows[0].mobile, message);
      status = sent.ok ? "SENT" : "FAILED";
      note = sent.ok ? null : sent.error;
    }
    const r = await query(
      `INSERT INTO reminders (patient_id, appointment_id, referral_id, task_id, channel, language, message, status, provider_note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [ctx.patientId, ctx.appt ? ctx.appt.id : null, b.referral_id || (ctx.appt ? ctx.appt.referral_id : null), b.task_id || null,
        b.channel, language, message, status, note, req.user.id]);
    await auditReq(req, "REMINDER", "patients", ctx.patientId, { channel: b.channel, status: status });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

async function listReminders(req, res, next) {
  try {
    if (!(await canAccessPatient(req.user, req.query.patient_id))) return res.status(404).json({ message: "Patient not found" });
    const r = await query("SELECT r.*, u.full_name AS created_by_name FROM reminders r LEFT JOIN users u ON u.id=r.created_by WHERE r.patient_id=$1 ORDER BY r.created_at DESC", [req.query.patient_id]);
    res.json(r.rows);
  } catch (err) { next(err); }
}

module.exports = { preview, sendReminder, listReminders, render };
