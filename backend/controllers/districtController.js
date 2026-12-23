// District analytics (aggregate, de-identified).
// Filters: village, phc, mandal (patient cohort); screening_status / referral_status (cohort has such a record, and those
// counts include only records in that status); date_from / date_to (each record counted by its own date: registration,
// screening, referral, appointment, investigation, diagnosis or task date).
// Breakdown cells with 1..(SMALL_CELL_THRESHOLD-1) people are suppressed ("<N") so individuals cannot be singled out.
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { query } = require("../config/db");
const { auditReq } = require("../utils/audit");
const THRESHOLD = require("../utils/smallCellThreshold");

const EXPORTS_PER_HOUR = Number(process.env.EXPORT_LIMIT_PER_HOUR || 20);
const SCREENING_STATUSES = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "REVIEWED", "RECAPTURE_REQUESTED", "DEFERRED", "REFERRED"];
const REFERRAL_STATUSES = ["CREATED", "ACCEPTED", "IN_PROGRESS", "COMPLETED", "CLOSED"];
const FILTER_KEYS = ["village", "phc", "mandal", "screening_status", "referral_status", "date_from", "date_to"];

// Returns { error } or { filters } with only valid, known values
function parseFilters(q) {
  const out = {};
  FILTER_KEYS.forEach(function (k) { out[k] = q[k] ? String(q[k]).slice(0, 120) : null; });
  if (out.screening_status && !SCREENING_STATUSES.includes(out.screening_status)) return { error: "Invalid screening status" };
  if (out.referral_status && !REFERRAL_STATUSES.includes(out.referral_status)) return { error: "Invalid referral status" };
  for (const k of ["date_from", "date_to"]) {
    if (out[k] && (!/^\d{4}-\d{2}-\d{2}$/.test(out[k]) || isNaN(new Date(out[k] + "T00:00:00")))) return { error: "Dates must be YYYY-MM-DD" };
  }
  if (out.date_from && out.date_to && out.date_from > out.date_to) return { error: "The start date must be before the end date" };
  return { filters: out };
}

// Builds the SQL fragments used by every query. All values are bound parameters.
function buildSql(fl, params) {
  function bind(v) { params.push(v); return "$" + params.length; }
  let cohort = "";
  ["village", "phc", "mandal"].forEach(function (k) { if (fl[k]) cohort += " AND p." + k + " = " + bind(fl[k]); });
  const ss = fl.screening_status ? bind(fl.screening_status) : null;
  const rs = fl.referral_status ? bind(fl.referral_status) : null;
  if (ss) cohort += " AND EXISTS (SELECT 1 FROM screenings fs WHERE fs.patient_id=p.id AND fs.status=" + ss + ")";
  if (rs) cohort += " AND EXISTS (SELECT 1 FROM referrals fr WHERE fr.patient_id=p.id AND fr.status=" + rs + ")";
  const from = fl.date_from ? bind(fl.date_from) : null;
  const to = fl.date_to ? bind(fl.date_to) : null;
  function inRange(col) { return (from ? " AND " + col + "::date >= " + from + "::date" : "") + (to ? " AND " + col + "::date <= " + to + "::date" : ""); }
  return {
    f: cohort,
    d: inRange,
    s: function (a) { return inRange(a + ".screening_date") + (ss ? " AND " + a + ".status=" + ss : ""); },
    r: function (a) { return inRange(a + ".referral_date") + (rs ? " AND " + a + ".status=" + rs : ""); },
  };
}
function pct(a, b) { return b ? Math.round((a / b) * 1000) / 10 : null; }
function suppress(n) { return THRESHOLD > 0 && n > 0 && n < THRESHOLD ? "<" + THRESHOLD : n; }

async function compute(fl) {
  const params = [];
  const B = buildSql(fl, params);
  const f = B.f;
  const S = B.s("s"), R = B.r("r");
  const P = "FROM patients p WHERE p.is_active" + f + B.d("p.created_at");
  const c = (await query(`SELECT
    (SELECT COUNT(*)::int ${P}) AS registered_patients,
    (SELECT COUNT(DISTINCT s.patient_id)::int FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S}) AS screened_patients,
    (SELECT COUNT(*)::int FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S}) AS total_screenings,
    (SELECT COUNT(*)::int FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active AND s.status<>'DRAFT' ${f} ${S}) AS submitted_screenings,
    (SELECT COUNT(*)::int FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active AND s.status IN ('SUBMITTED','UNDER_REVIEW') ${f} ${S}
       AND NOT EXISTS (SELECT 1 FROM clinical_reviews r WHERE r.screening_id=s.id)) AS pending_review,
    (SELECT COUNT(*)::int FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S} AND EXISTS (SELECT 1 FROM clinical_reviews r WHERE r.screening_id=s.id)) AS mo_reviewed,
    (SELECT COUNT(DISTINCT a.screening_id)::int FROM ai_analyses a JOIN screenings s ON s.id=a.screening_id JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S} AND a.outcome='SUSPICIOUS_FOR_REVIEW') AS ai_suspicious,
    (SELECT COUNT(DISTINCT a.screening_id)::int FROM ai_analyses a JOIN screenings s ON s.id=a.screening_id JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S} AND a.outcome='IMAGE_INSUFFICIENT') AS ai_insufficient,
    (SELECT COUNT(DISTINCT cr.screening_id)::int FROM clinical_reviews cr JOIN screenings s ON s.id=cr.screening_id JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S} AND (cr.is_urgent OR cr.clinical_impression ILIKE '%suspic%')) AS clinically_suspicious,
    (SELECT COUNT(*)::int FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE p.is_active ${f} ${R}) AS referrals,
    (SELECT COUNT(*)::int FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE p.is_active ${f} ${R} AND r.assessment_completed_at IS NOT NULL) AS referrals_assessed,
    (SELECT COUNT(*)::int FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE p.is_active ${f} ${R} AND r.due_by < CURRENT_DATE AND r.status NOT IN ('COMPLETED','CLOSED') AND r.assessment_completed_at IS NULL) AS referrals_overdue,
    (SELECT COUNT(*)::int FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE p.is_active ${f} ${B.d("a.appointment_date")} AND a.status='COMPLETED') AS appointments_completed,
    (SELECT COUNT(*)::int FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE p.is_active ${f} ${B.d("a.appointment_date")} AND a.status='MISSED') AS appointments_missed,
    (SELECT COUNT(*)::int FROM investigations i JOIN patients p ON p.id=i.patient_id WHERE p.is_active ${f} ${B.d("i.created_at")} AND i.investigation_type ILIKE '%biopsy%' AND i.status NOT IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED')) AS biopsies_pending,
    (SELECT COUNT(*)::int FROM investigations i JOIN patients p ON p.id=i.patient_id WHERE p.is_active ${f} ${B.d("i.created_at")} AND i.status IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED')) AS pathology_completed,
    (SELECT COUNT(DISTINCT d.patient_id)::int FROM diagnoses d JOIN patients p ON p.id=d.patient_id WHERE p.is_active ${f} ${B.d("d.created_at")}
       AND d.entered_role IN ('MEDICAL_OFFICER','SPECIALIST') AND d.category IN ('CLINICIAN_ASSESSED_PRECANCER','PATHOLOGY_CONFIRMED_MALIGNANCY','NO_MALIGNANCY_ON_PATHOLOGY')) AS clinician_confirmed_outcomes,
    (SELECT COUNT(DISTINCT d.patient_id)::int FROM diagnoses d JOIN patients p ON p.id=d.patient_id WHERE p.is_active ${f} ${B.d("d.created_at")} AND d.category IN ('CLINICIAN_ASSESSED_PRECANCER','PATHOLOGY_CONFIRMED_MALIGNANCY')) AS needing_treatment,
    (SELECT COUNT(DISTINCT t.patient_id)::int FROM treatments t JOIN patients p ON p.id=t.patient_id WHERE p.is_active ${f} ${B.d("t.created_at")} AND t.status IN ('STARTED','COMPLETED')) AS treatment_linked,
    (SELECT COUNT(DISTINCT x.patient_id)::int FROM (
       SELECT t.patient_id FROM navigation_tasks t WHERE t.status IN ('OPEN','IN_PROGRESS') AND t.due_date < CURRENT_DATE
       UNION SELECT tr.patient_id FROM treatments tr WHERE tr.status IN ('PLANNED','REFERRED_FOR_TREATMENT','STARTED') AND tr.next_followup_date < CURRENT_DATE
       ) x JOIN patients p ON p.id=x.patient_id WHERE p.is_active ${f}) AS followup_overdue,
    (SELECT COUNT(DISTINCT x.patient_id)::int FROM (
       SELECT t.patient_id FROM navigation_tasks t WHERE t.status='LOST_CONTACT'
       UNION SELECT tr.patient_id FROM treatments tr WHERE tr.status='LOST_TO_FOLLOW_UP') x JOIN patients p ON p.id=x.patient_id WHERE p.is_active ${f}) AS lost_to_follow_up,
    (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (fr.first_review - COALESCE(sub.submitted_at, s.screening_date))) / 3600)::numeric, 1)
       FROM screenings s JOIN patients p ON p.id=s.patient_id
       JOIN LATERAL (SELECT MIN(cr.signed_at) AS first_review FROM clinical_reviews cr WHERE cr.screening_id=s.id) fr ON fr.first_review IS NOT NULL
       LEFT JOIN LATERAL (SELECT MIN(e.created_at) AS submitted_at FROM audit_events e WHERE e.entity='screenings' AND e.entity_id=s.id AND e.action='SUBMIT') sub ON TRUE
       WHERE p.is_active ${f} ${S}) AS avg_hours_to_review,
    (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (d.first_dx - s.screening_date)) / 86400)::numeric, 1)
       FROM (SELECT patient_id, MIN(created_at) AS first_dx FROM diagnoses WHERE category IN ('CLINICIAN_ASSESSED_PRECANCER','PATHOLOGY_CONFIRMED_MALIGNANCY','NO_MALIGNANCY_ON_PATHOLOGY') GROUP BY patient_id) d
       JOIN LATERAL (SELECT MIN(screening_date) AS screening_date FROM screenings WHERE patient_id=d.patient_id) s ON TRUE
       JOIN patients p ON p.id=d.patient_id WHERE p.is_active ${f} ${B.d("d.first_dx")}) AS avg_days_to_diagnosis`, params)).rows[0];
  const rates = {
    screening_rate: pct(c.screened_patients, c.registered_patients),
    review_rate: pct(c.mo_reviewed, c.submitted_screenings),
    referral_completion_rate: pct(c.referrals_assessed, c.referrals),
    missed_appointment_rate: pct(c.appointments_missed, c.appointments_missed + c.appointments_completed),
    treatment_linkage_rate: pct(c.treatment_linked, c.needing_treatment),
  };
  const breakdown = async function (col) {
    const r = await query(`SELECT COALESCE(p.${col},'Unknown') AS name, COUNT(DISTINCT s.id)::int AS screenings,
      COUNT(DISTINCT rf.id)::int AS referrals, COUNT(DISTINCT CASE WHEN a.outcome='SUSPICIOUS_FOR_REVIEW' THEN s.id END)::int AS ai_suspicious
      FROM patients p LEFT JOIN screenings s ON s.patient_id=p.id ${S} LEFT JOIN referrals rf ON rf.patient_id=p.id ${B.r("rf")} LEFT JOIN ai_analyses a ON a.screening_id=s.id
      WHERE p.is_active ${f} GROUP BY 1 ORDER BY 2 DESC`, params);
    return r.rows.map(function (x) { return { name: x.name, screenings: suppress(x.screenings), referrals: suppress(x.referrals), ai_suspicious: suppress(x.ai_suspicious) }; });
  };
  const [byVillage, byPhc, byMandal, dx, monthly, options] = await Promise.all([
    breakdown("village"), breakdown("phc"), breakdown("mandal"),
    query(`SELECT d.category AS name, COUNT(DISTINCT d.patient_id)::int AS value FROM diagnoses d JOIN patients p ON p.id=d.patient_id WHERE p.is_active ${f} ${B.d("d.created_at")} GROUP BY 1`, params),
    query(`SELECT TO_CHAR(DATE_TRUNC('month',s.screening_date),'Mon YY') AS name, TO_CHAR(DATE_TRUNC('month',s.screening_date),'YYYY-MM') AS month_key, COUNT(*)::int AS value
           FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active ${f} ${S} GROUP BY 1,2 ORDER BY 2`, params),
    query("SELECT array_agg(DISTINCT village) FILTER (WHERE village IS NOT NULL) AS villages, array_agg(DISTINCT phc) FILTER (WHERE phc IS NOT NULL) AS phcs, array_agg(DISTINCT mandal) FILTER (WHERE mandal IS NOT NULL) AS mandals FROM patients WHERE is_active"),
  ]);
  return { filters: fl, counts: c, rates: rates,
    by_village: byVillage, by_phc: byPhc, by_mandal: byMandal,
    diagnoses: dx.rows.map(function (x) { return { name: x.name, value: suppress(x.value) }; }),
    monthly: monthly.rows.map(function (x) { return { name: x.name, month_key: x.month_key, value: x.value }; }),
    options: options.rows[0], small_cell_threshold: THRESHOLD, generated_at: new Date().toISOString() };
}

// GET /api/dashboard/district?village=&phc=&mandal=&screening_status=&referral_status=&date_from=&date_to=
async function district(req, res, next) {
  try {
    const p = parseFilters(req.query);
    if (p.error) return res.status(400).json({ code: "INVALID_FILTER", message: p.error });
    res.json(Object.assign(await compute(p.filters), { screening_statuses: SCREENING_STATUSES, referral_statuses: REFERRAL_STATUSES }));
  } catch (err) { next(err); }
}

const LABELS = {
  registered_patients: "Registered patients", screened_patients: "Patients screened", total_screenings: "Total screenings",
  submitted_screenings: "Screenings submitted for review", pending_review: "Screenings pending Medical Officer review",
  clinician_confirmed_outcomes: "Patients with clinician-confirmed outcome", followup_overdue: "Patients overdue for follow-up",
  mo_reviewed: "Medical Officer reviews", ai_suspicious: "AI (demo): suspicious finding for clinical review",
  ai_insufficient: "AI: image insufficient", clinically_suspicious: "Clinically suspicious (MO)", referrals: "Specialist referrals",
  referrals_assessed: "Referrals with specialist assessment", referrals_overdue: "Overdue referrals", appointments_completed: "Completed appointments",
  appointments_missed: "Missed appointments", biopsies_pending: "Pending biopsies", pathology_completed: "Completed pathology",
  needing_treatment: "Patients needing treatment", treatment_linked: "Patients linked to treatment", lost_to_follow_up: "Lost to follow-up",
  avg_hours_to_review: "Average time to MO review (hours)", avg_days_to_diagnosis: "Average time to diagnosis (days)",
  screening_rate: "Screening rate (% of registered)", review_rate: "Review rate (% of submitted)", referral_completion_rate: "Referral completion rate (%)",
  missed_appointment_rate: "Missed appointment rate (%)", treatment_linkage_rate: "Treatment linkage rate (%)",
};

// GET /api/dashboard/district/export?format=xlsx|pdf (aggregate only; audited; limited per hour)
async function exportDistrict(req, res, next) {
  try {
    const format = req.query.format === "pdf" ? "pdf" : "xlsx";
    const used = await query("SELECT COUNT(*)::int AS c FROM audit_events WHERE user_id=$1 AND action='EXPORT' AND created_at > NOW() - INTERVAL '1 hour'", [req.user.id]);
    if (used.rows[0].c >= EXPORTS_PER_HOUR) return res.status(429).json({ code: "EXPORT_LIMIT", message: "Export limit reached. Try again later" });
    const p = parseFilters(req.query);
    if (p.error) return res.status(400).json({ code: "INVALID_FILTER", message: p.error });
    const d = await compute(p.filters);
    await auditReq(req, "EXPORT", "district_report", null, { format: format, filters: d.filters });
    const rows = Object.keys(d.counts).map(function (k) { return [LABELS[k] || k, d.counts[k]]; })
      .concat(Object.keys(d.rates).map(function (k) { return [LABELS[k] || k, d.rates[k]]; }));
    const filterText = FILTER_KEYS.map(function (k) { return d.filters[k] ? k.replace("_", " ") + ": " + d.filters[k] : null; }).filter(Boolean).join(", ") || "All areas, all dates";
    const name = "aarogya-drishti-district-report-" + d.generated_at.slice(0, 10) + "." + format;
    res.setHeader("Content-Disposition", "attachment; filename=\"" + name + "\"");
    if (format === "xlsx") {
      const wb = new ExcelJS.Workbook();
      wb.creator = "Aarogya Drishti";
      const ws = wb.addWorksheet("Summary");
      ws.addRow(["Aarogya Drishti - district aggregate report (synthetic data)"]);
      ws.addRow(["Filters", filterText]);
      ws.addRow(["Generated", d.generated_at]);
      ws.addRow([]);
      ws.addRow(["Indicator", "Value"]).font = { bold: true };
      rows.forEach(function (r) { ws.addRow([r[0], r[1] === null ? "n/a" : r[1]]); });
      ws.getColumn(1).width = 46; ws.getColumn(2).width = 16;
      [["By village", d.by_village], ["By PHC", d.by_phc], ["By mandal", d.by_mandal]].forEach(function (pair) {
        const s = wb.addWorksheet(pair[0]);
        s.addRow(["Area", "Screenings", "Referrals", "AI suspicious"]).font = { bold: true };
        pair[1].forEach(function (x) { s.addRow([x.name, x.screenings, x.referrals, x.ai_suspicious]); });
        s.getColumn(1).width = 32;
      });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      await wb.xlsx.write(res);
      return res.end();
    }
    res.setHeader("Content-Type", "application/pdf");
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    doc.pipe(res);
    doc.fontSize(16).text("Aarogya Drishti - District aggregate report");
    doc.fontSize(9).fillColor("#555").text("Synthetic demonstration data. Aggregate figures only; cells below " + d.small_cell_threshold + " are suppressed.");
    doc.text("Filters: " + filterText + "    Generated: " + d.generated_at).moveDown();
    doc.fillColor("#000").fontSize(11);
    rows.forEach(function (r) { doc.text(r[0] + ": " + (r[1] === null ? "n/a" : r[1])); });
    doc.moveDown().fontSize(12).text("Screenings by PHC").fontSize(10);
    d.by_phc.forEach(function (x) { doc.text(x.name + " - screenings " + x.screenings + ", referrals " + x.referrals + ", AI suspicious " + x.ai_suspicious); });
    doc.end();
  } catch (err) { next(err); }
}

module.exports = { district, exportDistrict };
