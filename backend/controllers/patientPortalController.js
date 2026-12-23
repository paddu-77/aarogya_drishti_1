// Patient portal: a logged-in patient can read ONLY their own records.
// The patient id always comes from the verified token (req.user.patient_id), never from the request.
const path = require("path");
const { query } = require("../config/db");
const { logPatientAudit } = require("../utils/audit");
const { ALL_SLOTS } = require("./appointmentController");

// Hospitals a patient may request an appointment at (same list as the staff appointment form)
const HOSPITALS = ["District Hospital Sangareddy", "MNJ Cancer Hospital Hyderabad", "Government Dental College Hyderabad", "PHC Kondapur"];
const ACTIVE_APPT = ["REQUESTED", "CONFIRMED", "RESCHEDULED"];
const MAX_OPEN_REQUESTS = 3;
const BOOKING_WINDOW_DAYS = 90;

function pid(req) { return req.user.patient_id; }

// GET /api/patient-portal/me
async function getProfile(req, res, next) {
  try {
    const [p, acc, consents] = await Promise.all([
      query(`SELECT patient_code, full_name, age, TO_CHAR(date_of_birth, 'YYYY-MM-DD') AS date_of_birth, gender, mobile, village, habitation, gram_panchayat, mandal, phc,
             medical_history, created_at FROM patients WHERE id=$1`, [pid(req)]),
      query("SELECT preferred_language, last_login_at, created_at FROM patient_accounts WHERE id=$1", [req.user.id]),
      query("SELECT consent_type, consent_given, created_at FROM consents WHERE patient_id=$1 ORDER BY created_at DESC", [pid(req)]),
    ]);
    if (!p.rows[0]) return res.status(404).json({ message: "Patient record not found" });
    res.json({ patient: p.rows[0], account: acc.rows[0], consents: consents.rows });
  } catch (err) { next(err); }
}

// PUT /api/patient-portal/me/language { language: "en" | "te" }
async function setLanguage(req, res, next) {
  try {
    if (!["en", "te"].includes(req.body.language)) return res.status(400).json({ message: "Invalid language" });
    await query("UPDATE patient_accounts SET preferred_language=$1, updated_at=NOW() WHERE id=$2", [req.body.language, req.user.id]);
    res.json({ language: req.body.language });
  } catch (err) { next(err); }
}

// GET /api/patient-portal/appointments
async function listAppointments(req, res, next) {
  try {
    const r = await query(
      `SELECT a.id, a.referral_id, a.hospital_name, a.appointment_date, a.appointment_time, a.mode, a.status, a.created_at, a.updated_at,
         u.full_name AS specialist_name
       FROM appointments a LEFT JOIN users u ON u.id=a.specialist_id
       WHERE a.patient_id=$1 ORDER BY a.appointment_date DESC, a.appointment_time DESC`, [pid(req)]);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/patient-portal/booking-options
function bookingOptions(req, res) {
  res.json({ hospitals: HOSPITALS, booking_window_days: BOOKING_WINDOW_DAYS, max_open_requests: MAX_OPEN_REQUESTS });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const d = new Date(value + "T00:00:00");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const last = new Date(today.getTime() + BOOKING_WINDOW_DAYS * 864e5);
  return !isNaN(d) && d >= today && d <= last;
}

// GET /api/patient-portal/slots?hospital=..&date=..
async function availableSlots(req, res, next) {
  try {
    if (!HOSPITALS.includes(req.query.hospital)) return res.status(400).json({ code: "INVALID_HOSPITAL", message: "Select a hospital" });
    if (!validDate(req.query.date)) return res.status(400).json({ code: "INVALID_DATE", message: "Choose a date within the next " + BOOKING_WINDOW_DAYS + " days" });
    const r = await query("SELECT appointment_time FROM appointments WHERE hospital_name=$1 AND appointment_date=$2 AND status = ANY($3)",
      [req.query.hospital, req.query.date, ACTIVE_APPT]);
    const taken = r.rows.map(function (x) { return x.appointment_time; });
    res.json(ALL_SLOTS.filter(function (s) { return !taken.includes(s); }));
  } catch (err) { next(err); }
}

// POST /api/patient-portal/appointments { hospital_name, appointment_date, appointment_time, mode, referral_id?, notes? }
async function bookAppointment(req, res, next) {
  try {
    const b = req.body;
    if (!HOSPITALS.includes(b.hospital_name)) return res.status(400).json({ code: "INVALID_HOSPITAL", message: "Select a hospital" });
    if (!validDate(b.appointment_date)) return res.status(400).json({ code: "INVALID_DATE", message: "Choose a date within the next " + BOOKING_WINDOW_DAYS + " days" });
    if (!ALL_SLOTS.includes(b.appointment_time)) return res.status(400).json({ code: "INVALID_SLOT", message: "Select an available time slot" });
    const mode = b.mode === "VIDEO" ? "VIDEO" : "IN_PERSON";
    let referralId = null;
    if (b.referral_id) {
      const ref = await query("SELECT id FROM referrals WHERE id=$1 AND patient_id=$2", [b.referral_id, pid(req)]);
      if (!ref.rows[0]) return res.status(404).json({ message: "Referral not found" });
      referralId = ref.rows[0].id;
    }
    const open = await query("SELECT COUNT(*)::int AS c FROM appointments WHERE patient_id=$1 AND status='REQUESTED' AND appointment_date>=CURRENT_DATE", [pid(req)]);
    if (open.rows[0].c >= MAX_OPEN_REQUESTS) {
      return res.status(409).json({ code: "TOO_MANY_REQUESTS", message: "You already have " + MAX_OPEN_REQUESTS + " pending appointment requests" });
    }
    const notes = b.notes ? "Requested by patient: " + String(b.notes).slice(0, 500) : "Requested by patient via patient portal";
    let r;
    try {
      r = await query(
        `INSERT INTO appointments (referral_id, patient_id, hospital_name, appointment_date, appointment_time, mode, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, hospital_name, appointment_date, appointment_time, mode, status`,
        [referralId, pid(req), b.hospital_name, b.appointment_date, b.appointment_time, mode, notes]);
    } catch (err) {
      if (err.code === "23505" && err.constraint === "uq_slot") return res.status(409).json({ code: "SLOT_TAKEN", message: "This time slot was just booked. Please choose another slot" });
      throw err;
    }
    // The navigator confirms patient-requested appointments
    await query("INSERT INTO navigation_tasks (patient_id, referral_id, task_type, due_date, notes) VALUES ($1,$2,'CONTACT',CURRENT_DATE+1,'Patient requested an appointment online - confirm with patient')",
      [pid(req), referralId]);
    await logPatientAudit(req.user.id, "PATIENT_BOOK_APPOINTMENT", "appointments", r.rows[0].id);
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
}

// PUT /api/patient-portal/appointments/:id/cancel
async function cancelAppointment(req, res, next) {
  try {
    const r = await query(
      `UPDATE appointments SET status='CANCELLED', notes=COALESCE(notes || ' | ', '') || 'Cancelled by patient', updated_at=NOW()
       WHERE id=$1 AND patient_id=$2 AND status = ANY($3) AND appointment_date >= CURRENT_DATE RETURNING id, status`,
      [parseInt(req.params.id, 10) || 0, pid(req), ACTIVE_APPT]);
    if (!r.rows[0]) {
      const own = await query("SELECT 1 FROM appointments WHERE id=$1 AND patient_id=$2", [parseInt(req.params.id, 10) || 0, pid(req)]);
      if (!own.rows[0]) return res.status(404).json({ message: "Appointment not found" });
      return res.status(400).json({ code: "CANNOT_CANCEL", message: "This appointment can no longer be cancelled" });
    }
    await logPatientAudit(req.user.id, "PATIENT_CANCEL_APPOINTMENT", "appointments", r.rows[0].id);
    res.json(r.rows[0]);
  } catch (err) { next(err); }
}

// GET /api/patient-portal/screenings  -> screening history with Medical Officer review status
async function listScreenings(req, res, next) {
  try {
    const r = await query(
      `SELECT s.id, s.status, s.screening_date,
         (SELECT COUNT(*)::int FROM images i WHERE i.screening_id=s.id) AS image_count,
         (SELECT COUNT(*)::int FROM ai_analyses a WHERE a.screening_id=s.id AND a.status='SUCCESS' AND a.patient_released_at IS NOT NULL) AS ai_success_count,
         (SELECT COUNT(*)::int FROM ai_analyses a WHERE a.screening_id=s.id AND a.patient_released_at IS NOT NULL) AS ai_count,
         cr.decision AS review_decision, cr.is_urgent, cr.signed_at AS reviewed_at, mo.full_name AS reviewed_by,
         EXISTS (SELECT 1 FROM referrals rf WHERE rf.screening_id=s.id) AS referred
       FROM screenings s
       LEFT JOIN LATERAL (SELECT * FROM clinical_reviews c WHERE c.screening_id=s.id ORDER BY c.created_at DESC LIMIT 1) cr ON TRUE
       LEFT JOIN users mo ON mo.id=cr.medical_officer_id
       WHERE s.patient_id=$1 ORDER BY s.screening_date DESC`, [pid(req)]);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/patient-portal/screenings/:id  -> one screening report.
// Patient-facing AI output requires explicit clinician approval and release.
async function getScreening(req, res, next) {
  try {
    const s = await query("SELECT id, status, screening_date FROM screenings WHERE id=$1 AND patient_id=$2", [parseInt(req.params.id, 10) || 0, pid(req)]);
    if (!s.rows[0]) return res.status(404).json({ message: "Screening not found" });
    const id = s.rows[0].id;
    const [habits, symptoms, images, reviews, ai, referrals] = await Promise.all([
      query("SELECT habit, duration_years, frequency FROM screening_habits WHERE screening_id=$1", [id]),
      query("SELECT symptom, duration_weeks FROM screening_symptoms WHERE screening_id=$1", [id]),
      query("SELECT id, oral_view, quality_status, created_at FROM images WHERE screening_id=$1 ORDER BY id", [id]),
      query(`SELECT r.decision, r.is_urgent, r.signed_name, r.signed_at
             FROM clinical_reviews r WHERE r.screening_id=$1 ORDER BY r.created_at DESC`, [id]),
      query(`SELECT a.id, a.status, a.created_at, a.patient_release_status, a.patient_released_at,
             CASE WHEN a.patient_released_at IS NOT NULL THEN a.outcome END AS outcome,
             CASE WHEN a.patient_released_at IS NOT NULL THEN a.provider END AS provider,
             CASE WHEN a.patient_released_at IS NOT NULL THEN a.model_version END AS model_version,
             CASE WHEN a.patient_released_at IS NOT NULL THEN a.image_quality END AS image_quality,
             CASE WHEN a.patient_released_at IS NOT NULL THEN i.oral_view END AS oral_view,
             CASE WHEN a.patient_released_at IS NOT NULL THEN COALESCE((a.structured_output->>'is_demonstration')::boolean, FALSE) END AS is_demonstration
             FROM ai_analyses a LEFT JOIN images i ON i.id=a.image_id WHERE a.screening_id=$1 ORDER BY a.created_at DESC`, [id]),
      query(`SELECT id, hospital_name, specialty, priority, status, referral_date, patient_release_status, patient_released_at,
             CASE WHEN patient_released_at IS NOT NULL THEN reason END AS reason
             FROM referrals WHERE screening_id=$1`, [id]),
    ]);
    const aiReports = ai.rows.map(function (a) {
      return { id: a.id, status: a.patient_released_at ? a.status : "NOT_RELEASED", patient_release_status: a.patient_release_status,
        patient_released_at: a.patient_released_at, created_at: a.created_at, oral_view: a.oral_view, released: !!a.patient_released_at,
        outcome: a.outcome, provider: a.provider, model_version: a.model_version, image_quality: a.image_quality,
        is_demonstration: a.is_demonstration };
    });
    await logPatientAudit(req.user.id, "PATIENT_VIEW_SCREENING_RESULT", "screenings", id);
    res.json({ screening: s.rows[0], habits: habits.rows, symptoms: symptoms.rows, images: images.rows, reviews: reviews.rows,
      ai_reports: aiReports, referrals: referrals.rows });
  } catch (err) { next(err); }
}

// GET /api/patient-portal/images/:imageId/file  -> own oral photographs only
async function getImageFile(req, res, next) {
  try {
    const r = await query("SELECT file_name FROM images WHERE id=$1 AND patient_id=$2", [parseInt(req.params.imageId, 10) || 0, pid(req)]);
    if (!r.rows[0]) return res.status(404).json({ message: "Image not found" });
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.sendFile(path.join(__dirname, "../uploads", r.rows[0].file_name));
  } catch (err) { next(err); }
}

// GET /api/patient-portal/referrals -> referrals with specialist consultation details
async function listReferrals(req, res, next) {
  try {
    const [refs, consults] = await Promise.all([
      query(`SELECT r.id, r.screening_id, r.hospital_name, r.specialty, r.reason, r.priority, r.referral_date, r.status,
               CASE WHEN r.patient_released_at IS NOT NULL THEN r.specialist_assessment END AS specialist_assessment,
               CASE WHEN r.patient_released_at IS NOT NULL THEN r.recommendation END AS recommendation,
               CASE WHEN r.patient_released_at IS NOT NULL THEN r.reason END AS reason,
               r.patient_release_status, r.patient_released_at, r.updated_at, mo.full_name AS officer_name, sp.full_name AS specialist_name,
               nv.full_name AS navigator_name
             FROM referrals r LEFT JOIN users mo ON mo.id=r.medical_officer_id LEFT JOIN users sp ON sp.id=r.specialist_id
             LEFT JOIN users nv ON nv.id=r.navigator_id
             WHERE r.patient_id=$1 ORDER BY r.referral_date DESC, r.id DESC`, [pid(req)]),
      // Consultation notes are internal clinical notes and are not released to the patient portal
      query(`SELECT c.id, c.appointment_id,
                    CASE WHEN c.patient_released_at IS NOT NULL THEN c.outcome END AS outcome,
                    CASE WHEN c.patient_released_at IS NOT NULL THEN c.recommendation END AS recommendation,
                    c.is_demo_call, c.created_at, c.patient_release_status, c.patient_released_at,
                    u.full_name AS specialist_name, a.mode
             FROM consultations c LEFT JOIN users u ON u.id=c.specialist_id LEFT JOIN appointments a ON a.id=c.appointment_id
             WHERE c.patient_id=$1 ORDER BY c.created_at DESC`, [pid(req)]),
    ]);
    await logPatientAudit(req.user.id, "PATIENT_VIEW_RELEASED_RESULTS", "patients", pid(req));
    res.json({ referrals: refs.rows, consultations: consults.rows });
  } catch (err) { next(err); }
}

// GET /api/patient-portal/investigations -> diagnostic / biopsy status.
// Results (summary, clinician review, next step, report file) are released only after a clinician has reviewed the report.
async function listInvestigations(req, res, next) {
  try {
    const r = await query(
      `SELECT id, referral_id, investigation_type, status, sample_collection_date, created_at, updated_at,
         (patient_released_at IS NOT NULL) AS result_released, patient_release_status, patient_released_at,
         CASE WHEN patient_released_at IS NOT NULL THEN report_summary END AS report_summary,
         CASE WHEN patient_released_at IS NOT NULL THEN doctor_review END AS doctor_review,
         CASE WHEN patient_released_at IS NOT NULL THEN next_action END AS next_action,
         (report_file IS NOT NULL AND patient_released_at IS NOT NULL) AS has_report
       FROM investigations WHERE patient_id=$1 ORDER BY updated_at DESC`, [pid(req)]);
    await logPatientAudit(req.user.id, "PATIENT_VIEW_INVESTIGATIONS", "patients", pid(req));
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/patient-portal/investigations/:id/report (released after clinician review)
async function getInvestigationReport(req, res, next) {
  try {
    const r = await query("SELECT report_file FROM investigations WHERE id=$1 AND patient_id=$2 AND patient_released_at IS NOT NULL", [parseInt(req.params.id, 10) || 0, pid(req)]);
    if (!r.rows[0] || !r.rows[0].report_file) return res.status(404).json({ message: "No report uploaded" });
    await logPatientAudit(req.user.id, "PATIENT_VIEW_REPORT", "investigations", parseInt(req.params.id, 10));
    res.sendFile(path.join(__dirname, "../uploads", r.rows[0].report_file));
  } catch (err) { next(err); }
}

// GET /api/patient-portal/follow-ups -> follow-up tasks and upcoming appointments
async function listFollowUps(req, res, next) {
  try {
    const [tasks, upcoming] = await Promise.all([
      query(`SELECT t.id, t.task_type, t.due_date, t.status, t.updated_at, r.hospital_name
             FROM navigation_tasks t LEFT JOIN referrals r ON r.id=t.referral_id
             WHERE t.patient_id=$1 ORDER BY t.status IN ('DONE','UNREACHABLE'), t.due_date NULLS LAST`, [pid(req)]),
      query(`SELECT id, hospital_name, appointment_date, appointment_time, mode, status FROM appointments
             WHERE patient_id=$1 AND status = ANY($2) AND appointment_date >= CURRENT_DATE ORDER BY appointment_date, appointment_time`, [pid(req), ACTIVE_APPT]),
    ]);
    res.json({ tasks: tasks.rows, upcoming_appointments: upcoming.rows });
  } catch (err) { next(err); }
}

// GET /api/patient-portal/notifications
// Built from the patient's own records. Each item has a type code + params so the UI can translate it.
async function listNotifications(req, res, next) {
  try {
    const id = pid(req);
    const r = await query(
      `SELECT * FROM (
         SELECT 'APPOINTMENT_UPCOMING' AS type, a.id AS ref, a.updated_at AS at,
           json_build_object('date', a.appointment_date, 'time', a.appointment_time, 'hospital', a.hospital_name, 'mode', a.mode) AS params
         FROM appointments a WHERE a.patient_id=$1 AND a.status IN ('CONFIRMED','RESCHEDULED') AND a.appointment_date BETWEEN CURRENT_DATE AND CURRENT_DATE+7
         UNION ALL
         SELECT 'APPOINTMENT_' || a.status, a.id, a.updated_at,
           json_build_object('date', a.appointment_date, 'time', a.appointment_time, 'hospital', a.hospital_name, 'mode', a.mode)
         FROM appointments a WHERE a.patient_id=$1 AND a.status IN ('CONFIRMED','RESCHEDULED','CANCELLED','MISSED') AND a.updated_at > NOW() - INTERVAL '60 days'
         UNION ALL
         SELECT 'SCREENING_REVIEWED', c.screening_id, c.signed_at, json_build_object('decision', c.decision)
         FROM clinical_reviews c JOIN screenings s ON s.id=c.screening_id WHERE s.patient_id=$1
         UNION ALL
         SELECT 'REFERRAL_' || r.status, r.id, r.updated_at, json_build_object('hospital', r.hospital_name, 'specialty', r.specialty)
         FROM referrals r WHERE r.patient_id=$1
         UNION ALL
         SELECT 'INVESTIGATION_' || i.status, i.id, i.updated_at, json_build_object('test', i.investigation_type)
         FROM investigations i WHERE i.patient_id=$1
         UNION ALL
         SELECT 'FOLLOW_UP_DUE', t.id, t.created_at, json_build_object('task', t.task_type, 'date', t.due_date)
         FROM navigation_tasks t WHERE t.patient_id=$1 AND t.status IN ('OPEN','IN_PROGRESS')
         UNION ALL
         SELECT 'IMAGE_REPLACEMENT_' || e.status, q.id, e.created_at,
           json_build_object('request_id',q.id,'reason',e.reason,'other_reason',e.other_reason,
             'instructions',e.patient_instructions,'status',e.status,'date',e.created_at,
             'screening_date',s.screening_date,'requesting_doctor_name',doctor.full_name)
         FROM image_replacement_events e JOIN image_replacement_requests q ON q.id=e.request_id
         JOIN screenings s ON s.id=q.screening_id
         JOIN users doctor ON doctor.id=q.requested_by_user_id
         WHERE q.patient_id=$1
       ) n ORDER BY at DESC LIMIT 50`, [id]);
    res.json(r.rows);
  } catch (err) { next(err); }
}

// GET /api/patient-portal/summary -> numbers for the patient dashboard home
async function getSummary(req, res, next) {
  try {
    const r = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM screenings WHERE patient_id=$1) AS screenings,
         (SELECT COUNT(*)::int FROM screenings s WHERE patient_id=$1 AND NOT EXISTS (SELECT 1 FROM clinical_reviews c WHERE c.screening_id=s.id) AND s.status<>'DRAFT') AS awaiting_review,
         (SELECT COUNT(*)::int FROM appointments WHERE patient_id=$1 AND status = ANY($2) AND appointment_date>=CURRENT_DATE) AS upcoming_appointments,
         (SELECT COUNT(*)::int FROM referrals WHERE patient_id=$1 AND status NOT IN ('COMPLETED','CLOSED')) AS open_referrals,
         (SELECT COUNT(*)::int FROM investigations WHERE patient_id=$1 AND status NOT IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED')) AS pending_tests,
         (SELECT COUNT(*)::int FROM navigation_tasks WHERE patient_id=$1 AND status IN ('OPEN','IN_PROGRESS')) AS open_follow_ups`,
      [pid(req), ACTIVE_APPT]);
    const nextAppt = await query(
      `SELECT id, hospital_name, appointment_date, appointment_time, mode, status FROM appointments
       WHERE patient_id=$1 AND status = ANY($2) AND appointment_date>=CURRENT_DATE ORDER BY appointment_date, appointment_time LIMIT 1`, [pid(req), ACTIVE_APPT]);
    res.json({ counts: r.rows[0], next_appointment: nextAppt.rows[0] || null });
  } catch (err) { next(err); }
}

module.exports = { getProfile, setLanguage, listAppointments, bookingOptions, availableSlots, bookAppointment, cancelAppointment,
  listScreenings, getScreening, getImageFile, listReferrals, listInvestigations, getInvestigationReport, listFollowUps,
  listNotifications, getSummary };
