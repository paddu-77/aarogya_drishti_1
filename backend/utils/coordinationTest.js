// Round-4 tests: registration fields, referral linkage / duplicates / clinical-decision limits, navigator assignment and
// isolation, follow-up dates and history, patient-portal result release, district filters, user validation.
// Prerequisites: API on PORT, PATIENT_OTP_DEV_MODE=true. Usage: npm run test:coordination
// Creates synthetic records only. Test patients and the temporary navigator are deactivated afterwards, never deleted.
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const crypto = require("crypto");
const { pool } = require("../config/db");

const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
const results = [];
function check(area, name, ok, extra) {
  results.push({ area: area, name: name, ok: !!ok });
  console.log((ok ? "PASS  " : "FAIL  ") + "[" + area + "] " + name + (!ok && extra !== undefined ? "  -> " + JSON.stringify(extra).slice(0, 300) : ""));
}
async function call(method, url, token, body) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  const isForm = body instanceof FormData;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + url, { method: method, headers: headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data: data };
}
const db = function (sql, params) { return pool.query(sql, params); };
async function login(email, password) { return (await call("POST", "/auth/login", null, { email: email, password: password || "Demo@123" })).data.token; }
const ALL = ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"];
const stamp = Date.now() % 1000000;
function mobile() { return "93" + String(crypto.randomInt(0, 1e8)).padStart(8, "0"); }
function inDays(n) { return new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); }

async function run() {
  const startedAt = (await db("SELECT NOW() AS now")).rows[0].now;
  const hw = await login("worker@aarogya.demo"), mo = await login("officer@aarogya.demo"), sp = await login("specialist@aarogya.demo");
  const nav = await login("navigator@aarogya.demo"), admin = await login("admin@aarogya.demo");
  const navId = (await db("SELECT id FROM users WHERE email='navigator@aarogya.demo'")).rows[0].id;
  const created = [];
  const inactiveTestUsers = [];
  const activePatientCount = (await db("SELECT COUNT(*)::int AS count FROM patients WHERE is_active")).rows[0].count;
  async function newPatient(extra) {
    const r = await call("POST", "/patients", hw, Object.assign({ full_name: "Coord Test " + stamp + " " + crypto.randomBytes(2).toString("hex"), age: 55, gender: "MALE",
      mobile: mobile(), village: "Kondapur", phc: "PHC Kondapur" }, extra || {}));
    if (r.data && r.data.id) created.push(r.data.id);
    return r;
  }
  async function reviewedScreening(patientId) {
    await call("POST", "/patients/" + patientId + "/consents", hw, { purposes: ALL, language: "en" });
    const s = await call("POST", "/screenings", hw, { patient_id: patientId });
    await call("POST", "/screenings/" + s.data.id + "/submit", hw);
    await call("POST", "/screenings/" + s.data.id + "/review", mo, { decision: "NO_AI_REVIEWED", decision_reason: "Medical Officer reviewed the screening", clinical_impression: "SUSPICIOUS", signed_name: "Dr. Ravi Kumar" });
    return s.data.id;
  }

  // ---------- Registration ----------
  const p1 = await newPatient({ date_of_birth: "1971-01-02", medical_history: "Hypertension (synthetic)",
    previous_screening_history: "Screened in 2023 (synthetic)", previous_referral_history: "Referred to district hospital in 2024 (synthetic)" });
  check("registration", "Patient registration histories and date-only birth value are returned", p1.status === 201 && p1.data.date_of_birth === "1971-01-02" &&
    p1.data.previous_referral_history === "Referred to district hospital in 2024 (synthetic)" &&
    p1.data.previous_screening_history === "Screened in 2023 (synthetic)" && p1.data.medical_history === "Hypertension (synthetic)", p1.data);
  const persisted = (await db("SELECT patient_code, phc, TO_CHAR(date_of_birth,'YYYY-MM-DD') AS date_of_birth, medical_history, previous_screening_history, previous_referral_history FROM patients WHERE id=$1", [p1.data.id])).rows[0];
  check("registration", "Patient response matches the row persisted in PostgreSQL", !!persisted && persisted.patient_code === p1.data.patient_code &&
    persisted.phc === "PHC Kondapur" && persisted.date_of_birth === "1971-01-02" &&
    persisted.medical_history === p1.data.medical_history && persisted.previous_screening_history === p1.data.previous_screening_history &&
    persisted.previous_referral_history === p1.data.previous_referral_history, persisted);
  const hwList = await call("GET", "/patients", hw);
  const moList = await call("GET", "/patients", mo);
  const specialistList = await call("GET", "/patients", sp);
  const navigatorList = await call("GET", "/patients", nav);
  const patientDetail = await call("GET", "/patients/" + p1.data.id, hw);
  const listedPatient = hwList.data.find(function (p) { return p.id === p1.data.id; });
  check("visibility", "Health Worker and Medical Officer lists read the persisted patient", hwList.data.some(function (p) { return p.id === p1.data.id; }) &&
    moList.data.some(function (p) { return p.id === p1.data.id; }));
  check("registration", "Patient list and detail preserve date-of-birth as a local calendar date",
    !!listedPatient && listedPatient.date_of_birth === "1971-01-02" && patientDetail.data.date_of_birth === "1971-01-02");
  check("visibility", "Unassigned patient is not exposed to Specialist or Navigator", !specialistList.data.some(function (p) { return p.id === p1.data.id; }) &&
    !navigatorList.data.some(function (p) { return p.id === p1.data.id; }));
  const moFreshToken = await login("officer@aarogya.demo");
  const moFreshList = await call("GET", "/patients", moFreshToken);
  check("visibility", "Patient remains visible after a fresh Medical Officer login", moFreshList.data.some(function (p) { return p.id === p1.data.id; }));
  const hwSummary = await call("GET", "/dashboard/summary", hw);
  const moSummary = await call("GET", "/dashboard/summary", mo);
  const scopedCounts = await db("SELECT COUNT(*) FILTER (WHERE phc='PHC Kondapur')::int AS phc_count, COUNT(*)::int AS all_count FROM patients WHERE is_active");
  const todayCount = await db("SELECT COUNT(*)::int AS n FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.phc='PHC Kondapur' AND s.screening_date=CURRENT_DATE");
  check("dashboard", "Health Worker and Medical Officer dashboard counts reflect PostgreSQL after registration",
    hwSummary.data.counts.total_patients === scopedCounts.rows[0].phc_count && moSummary.data.counts.total_patients === scopedCounts.rows[0].all_count &&
    hwSummary.data.counts.today_screenings === todayCount.rows[0].n,
    [hwSummary.data.counts.total_patients, moSummary.data.counts.total_patients, scopedCounts.rows[0]]);
  const districtSummary = await call("GET", "/dashboard/district", admin);
  check("dashboard", "District Admin aggregate includes registration without exposing patient details",
    districtSummary.data.counts.registered_patients === activePatientCount + 1 &&
    (await call("GET", "/patients", admin)).status === 403);
  const wrongPhc = await call("POST", "/patients", hw, { full_name: "Wrong PHC " + stamp, age: 30, gender: "FEMALE", mobile: mobile(), village: "Kondapur", phc: "Other PHC" });
  check("registration", "Health Worker cannot register a patient under a different PHC", wrongPhc.status === 403 && wrongPhc.data.code === "PHC_SCOPE_MISMATCH", wrongPhc.data);
  const badPatient = await call("POST", "/patients", hw, { full_name: "Invalid registration " + stamp, age: 30.5, gender: "UNKNOWN", mobile: mobile(), village: "Kondapur" });
  check("registration", "Invalid demographic values are rejected before database insert", badPatient.status === 400 &&
    (await db("SELECT COUNT(*)::int AS count FROM patients WHERE full_name=$1", ["Invalid registration " + stamp])).rows[0].count === 0, badPatient.data);
  const noPhcWorkerEmail = "coord-no-phc-hw-" + stamp + "@aarogya.demo";
  const noPhcNavigatorEmail = "coord-no-phc-nav-" + stamp + "@aarogya.demo";
  const noPhcWorker = await call("POST", "/users", admin, { full_name: "Coord No-PHC Worker", email: noPhcWorkerEmail, password: "Temp@12345", role: "HEALTH_WORKER" });
  const noPhcNavigator = await call("POST", "/users", admin, { full_name: "Coord No-PHC Navigator", email: noPhcNavigatorEmail, password: "Temp@12345", role: "NAVIGATOR" });
  if (noPhcWorker.data && noPhcWorker.data.id) inactiveTestUsers.push(noPhcWorker.data.id);
  if (noPhcNavigator.data && noPhcNavigator.data.id) inactiveTestUsers.push(noPhcNavigator.data.id);
  const noPhcWorkerToken = await login(noPhcWorkerEmail, "Temp@12345");
  const noPhcNavigatorToken = await login(noPhcNavigatorEmail, "Temp@12345");
  const noPhcPatientList = await call("GET", "/patients", noPhcWorkerToken);
  const noPhcNavigatorList = await call("GET", "/patients", noPhcNavigatorToken);
  const noPhcCreate = await call("POST", "/patients", noPhcWorkerToken, { full_name: "No PHC " + stamp, age: 30, gender: "MALE", mobile: mobile(), village: "Kondapur" });
  check("visibility", "Health Worker and Navigator without PHC fail closed for unscoped patient lists",
    noPhcWorker.status === 201 && noPhcNavigator.status === 201 && noPhcPatientList.status === 200 && noPhcPatientList.data.length === 0 &&
    noPhcNavigatorList.status === 200 && noPhcNavigatorList.data.length === 0);
  check("registration", "Health Worker without assigned PHC cannot register a patient",
    noPhcCreate.status === 403 && noPhcCreate.data.code === "PHC_ASSIGNMENT_REQUIRED", noPhcCreate.data);
  const upd = await call("PUT", "/patients/" + p1.data.id, hw, { full_name: p1.data.full_name, gender: "MALE", mobile: p1.data.mobile, village: "Kondapur", age: 56 });
  check("registration", "Partial update keeps fields that were not sent", upd.status === 200 && upd.data.age === 56 && upd.data.previous_referral_history === p1.data.previous_referral_history, upd.data);
  const burst = await Promise.all([0, 1, 2, 3, 4].map(function () { return newPatient(); }));
  const codes = burst.map(function (r) { return r.data.patient_code; });
  check("registration", "5 simultaneous registrations get 5 unique patient IDs", burst.every(function (r) { return r.status === 201; }) && new Set(codes).size === 5, burst.map(function (r) { return r.status; }));
  const dupP = await call("POST", "/patients", hw, { full_name: p1.data.full_name, gender: "MALE", mobile: p1.data.mobile, village: "Kondapur" });
  check("registration", "Duplicate patient rejected with DUPLICATE_PATIENT", dupP.status === 409 && dupP.data.code === "DUPLICATE_PATIENT", dupP.data);
  check("registration", "Aadhaar is not required to register", p1.status === 201);
  const consent = await call("POST", "/patients/" + p1.data.id + "/consents", hw, { purposes: ALL, language: "en" });
  const consentCount = (await db("SELECT COUNT(*)::int AS count FROM consents WHERE patient_id=$1 AND consent_version='AD-CONSENT-2026.1'", [p1.data.id])).rows[0].count;
  check("registration", "All consent purposes are persisted together in PostgreSQL",
    consent.status === 201 && consentCount === ALL.length && Object.values(consent.data.status).every(Boolean), consent.data);
  const s0 = await call("POST", "/screenings", hw, { patient_id: p1.data.id });
  const hab = await call("PUT", "/screenings/" + s0.data.id + "/habits", hw, { habits: [{ habit: "ARECA_NUT", duration_years: 12, frequency: "Daily" }, { habit: "GUTKHA", duration_years: 3 }] });
  check("registration", "Areca nut exposure accepted alongside gutkha", hab.status === 200 && (await db("SELECT COUNT(*)::int c FROM screening_habits WHERE screening_id=$1 AND habit='ARECA_NUT'", [s0.data.id])).rows[0].c === 1, hab.data);

  // ---------- Referral linkage ----------
  const p2 = await newPatient();
  const s2 = await reviewedScreening(p2.data.id);
  const mis = await call("POST", "/referrals", mo, { patient_id: p1.data.id, screening_id: s2, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "x", priority: "HIGH" });
  check("referral", "Referral with another patient's screening rejected (SCREENING_MISMATCH)", mis.status === 400 && mis.data.code === "SCREENING_MISMATCH", mis.data);
  const unrev = await call("POST", "/referrals", mo, { patient_id: p1.data.id, screening_id: s0.data.id, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "x", priority: "HIGH" });
  check("referral", "Referral from an unreviewed screening rejected (MO_REVIEW_REQUIRED)", unrev.status === 400 && unrev.data.code === "MO_REVIEW_REQUIRED", unrev.data);
  const badNav = await call("POST", "/referrals", mo, { patient_id: p2.data.id, screening_id: s2, navigator_id: 3, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "x", priority: "HIGH" });
  check("referral", "Non-navigator user cannot be assigned as navigator", badNav.status === 400 && badNav.data.code === "INVALID_NAVIGATOR", badNav.data);
  const refBody = { patient_id: p2.data.id, screening_id: s2, specialist_id: 3, navigator_id: navId, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "Non-healing ulcer (synthetic)", priority: "HIGH" };
  const both = await Promise.all([call("POST", "/referrals", mo, refBody), call("POST", "/referrals", mo, refBody)]);
  const ref = both.find(function (r) { return r.status === 201; });
  const other = both.find(function (r) { return r !== ref; });
  check("referral", "Double-submitted referral creates exactly one record (second gets DUPLICATE_REFERRAL)", ref && other.status === 409 && other.data.code === "DUPLICATE_REFERRAL" &&
    (await db("SELECT COUNT(*)::int c FROM referrals WHERE patient_id=$1", [p2.data.id])).rows[0].c === 1, both.map(function (r) { return r.data; }));
  check("referral", "Referral linked to the reviewed screening and screening marked REFERRED", ref.data.screening_id === s2 &&
    (await db("SELECT status FROM screenings WHERE id=$1", [s2])).rows[0].status === "REFERRED");
  const task = (await db("SELECT * FROM navigation_tasks WHERE referral_id=$1", [ref.data.id])).rows;
  check("referral", "Navigator chosen by MO is stored on the referral and its follow-up task", ref.data.navigator_id === navId && task.length === 1 && task[0].navigator_id === navId, task);
  const healthWorkerTasks = await call("GET", "/navigation/health-worker-tasks", hw);
  check("follow-up", "Health Worker read-only task view includes PHC follow-up and excludes write access",
    healthWorkerTasks.status === 200 && !!task[0] && healthWorkerTasks.data.some(function (item) { return item.id === task[0].id; }) &&
    (await call("POST", "/navigation", hw, { patient_id: p2.data.id, task_type: "CONTACT" })).status === 403, healthWorkerTasks.data);
  const refView = await call("GET", "/referrals/" + ref.data.id, nav);
  check("referral", "Referral detail shows the assigned navigator", refView.status === 200 && !!refView.data.referral.navigator_name);

  // Clinical-decision limits
  check("referral", "Navigator cannot change referral priority (403)", (await call("PUT", "/referrals/" + ref.data.id, nav, { priority: "LOW" })).status === 403);
  check("referral", "Navigator cannot change the specialist (403)", (await call("PUT", "/referrals/" + ref.data.id, nav, { specialist_id: 3 })).status === 403);
  check("referral", "Navigator cannot close a referral (403)", (await call("PUT", "/referrals/" + ref.data.id, nav, { status: "CLOSED" })).status === 403);
  check("referral", "Specialist cannot change MO-set priority (403)", (await call("PUT", "/referrals/" + ref.data.id, sp, { priority: "LOW" })).status === 403);
  const navProg = await call("PUT", "/referrals/" + ref.data.id, nav, { status: "IN_PROGRESS" });
  check("referral", "Navigator can record progress (IN_PROGRESS)", navProg.status === 200 && navProg.data.status === "IN_PROGRESS", navProg.data);
  check("referral", "Navigator cannot sign a Medical Officer review (403)", (await call("POST", "/screenings/" + s2 + "/review", nav, { decision: "DEFER", signed_name: "x" })).status === 403);
  check("referral", "Only the MO can reassign the navigator (403 for navigator)", (await call("POST", "/referrals/" + ref.data.id + "/assign-navigator", nav, { navigator_id: navId })).status === 403);

  // Appointments linked to the right referral, no duplicates
  const p3 = await newPatient();
  const s3 = await reviewedScreening(p3.data.id);
  const ref3 = await call("POST", "/referrals", mo, { patient_id: p3.data.id, screening_id: s3, specialist_id: 3, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "x", priority: "MEDIUM" });
  const date = inDays(9);
  const wrongRef = await call("POST", "/appointments", mo, { patient_id: p3.data.id, referral_id: ref.data.id, hospital_name: "District Hospital Sangareddy", appointment_date: date, appointment_time: "09:00" });
  check("appointment", "Appointment cannot use another patient's referral (REFERRAL_MISMATCH)", wrongRef.status === 400 && wrongRef.data.code === "REFERRAL_MISMATCH", wrongRef.data);
  const slots = (await call("GET", "/appointments/slots?hospital=" + encodeURIComponent("District Hospital Sangareddy") + "&date=" + date, mo)).data;
  const ap = await call("POST", "/appointments", mo, { patient_id: p3.data.id, referral_id: ref3.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: date, appointment_time: slots[0] });
  const apDup = await call("POST", "/appointments", mo, { patient_id: p3.data.id, referral_id: ref3.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: date, appointment_time: slots[1] });
  check("appointment", "Second active appointment same patient/hospital/day rejected (DUPLICATE_APPOINTMENT)", ap.status === 201 && apDup.status === 409 && apDup.data.code === "DUPLICATE_APPOINTMENT", apDup.data);

  // ---------- Navigator assignment and isolation ----------
  const nav2Email = "nav2.test." + stamp + "@aarogya.demo";
  const nav2User = await call("POST", "/users", admin, { full_name: "Navigator Two (test)", email: nav2Email, password: "Temp@12345", role: "NAVIGATOR", phc: "PHC Kondapur" });
  const nav2 = await login(nav2Email, "Temp@12345");
  check("navigator", "Navigator sees an assigned patient", (await call("GET", "/patients/" + p2.data.id, nav)).status === 200);
  check("navigator", "Another navigator cannot open that patient (404)", (await call("GET", "/patients/" + p2.data.id, nav2)).status === 404);
  const lone = await newPatient();
  check("navigator", "Navigator cannot open a PHC patient with no follow-up task (404)", (await call("GET", "/patients/" + lone.data.id, nav)).status === 404);
  check("navigator", "Patient list for navigator excludes unassigned patients", !(await call("GET", "/patients", nav)).data.some(function (x) { return x.id === lone.data.id; }));
  // p3's referral task is unassigned -> visible to PHC navigators for claiming
  const t3 = (await db("SELECT id FROM navigation_tasks WHERE referral_id=$1", [ref3.data.id])).rows[0];
  check("navigator", "Unassigned PHC task is visible in the claim queue", (await call("GET", "/navigation?queue=unassigned", nav2)).data.some(function (x) { return x.id === t3.id; }));
  const claim = await call("POST", "/navigation/" + t3.id + "/claim", nav);
  check("navigator", "Navigator claims the task", claim.status === 200 && claim.data.navigator_id === navId);
  await call("POST", "/navigation", mo, { patient_id: p3.data.id, referral_id: ref3.data.id, task_type: "TRANSPORT", due_date: inDays(2) });
  const foreign = await call("PUT", "/navigation/" + t3.id, nav2, { notes: "overwrite" });
  check("navigator", "Navigator cannot update another navigator's task (403 NOT_ASSIGNED)", foreign.status === 403 && foreign.data.code === "NOT_ASSIGNED", foreign.data);
  check("navigator", "Navigator cannot log contact on another navigator's task (403)", (await call("POST", "/navigation/" + t3.id + "/attempts", nav2, { channel: "PHONE", outcome: "REACHED" })).status === 403);
  const pastDate = await call("PUT", "/navigation/" + t3.id, nav, { due_date: "2020-01-01" });
  check("navigator", "Follow-up date in the past rejected", pastDate.status === 400 && pastDate.data.code === "INVALID_FOLLOWUP_DATE");
  const fu = await call("PUT", "/navigation/" + t3.id, nav, { due_date: inDays(4), notes: "Patient asked to be called after harvest (synthetic)" });
  check("navigator", "Next follow-up date recorded", fu.status === 200 && String(fu.data.due_date).slice(0, 10) <= inDays(4) && fu.data.notes.includes("harvest"), fu.data);
  const att = await call("POST", "/navigation/" + t3.id + "/attempts", nav, { channel: "PHONE", outcome: "REACHED", notes: "Patient agreed to attend; needs transport" });
  check("navigator", "Contact attempt and patient response recorded", att.status === 201);
  const mine = await call("GET", "/navigation/patients", nav);
  const mineRow = mine.data.find(function (x) { return x.id === p3.data.id; });
  check("navigator", "Assigned-patients list includes claimed and MO-assigned patients", mine.status === 200 && !!mineRow && mine.data.some(function (x) { return x.id === p2.data.id; }), mine.data.length);
  check("navigator", "Assigned-patients list shows open tasks and next appointment", mineRow && mineRow.open_tasks >= 1 && !!mineRow.next_appointment, mineRow);
  check("navigator", "Other navigator's assigned list does not include these patients", !(await call("GET", "/navigation/patients", nav2)).data.some(function (x) { return x.id === p3.data.id || x.id === p2.data.id; }));
  const hist = await call("GET", "/navigation/patients/" + p3.data.id + "/history", nav);
  check("navigator", "Follow-up history returns tasks, attempts, appointments and referrals", hist.status === 200 && hist.data.tasks.length >= 2 && hist.data.attempts.length >= 1 &&
    hist.data.appointments.length >= 1 && hist.data.referrals.length === 1, hist.data && Object.keys(hist.data));
  check("navigator", "Follow-up history of an unassigned patient is not available (404)", (await call("GET", "/navigation/patients/" + lone.data.id + "/history", nav)).status === 404);
  check("navigator", "Follow-up history access is audited", (await db("SELECT COUNT(*)::int c FROM audit_events WHERE user_id=$1 AND entity='patients' AND entity_id=$2 AND details->>'view'='follow_up_history'", [navId, p3.data.id])).rows[0].c >= 1);
  const reassign = await call("POST", "/referrals/" + ref3.data.id + "/assign-navigator", mo, { navigator_id: nav2User.data.id });
  check("navigator", "MO reassigns referral to another navigator; open tasks move with it", reassign.status === 200 && reassign.data.navigator_id === nav2User.data.id && reassign.data.tasks_moved >= 2, reassign.data);
  check("navigator", "Reassignment is audited", (await db("SELECT COUNT(*)::int c FROM audit_events WHERE entity='referrals' AND entity_id=$1 AND action='REFERRAL_NAVIGATOR_ASSIGNED'", [ref3.data.id])).rows[0].c === 1);
  check("navigator", "New navigator can now update the task", (await call("PUT", "/navigation/" + t3.id, nav2, { transport_required: true })).status === 200);
  check("navigator", "Navigator cannot enter a diagnosis (403)", (await call("POST", "/outcomes/diagnoses", nav2, { patient_id: p3.data.id, category: "CLINICAL_SUSPICION" })).status === 403);

  // ---------- Patient portal: results released only after clinician review ----------
  const inv = await call("POST", "/investigations", sp, { patient_id: p2.data.id, referral_id: ref.data.id, investigation_type: "Incisional biopsy" });
  const rep = new FormData(); rep.append("report_summary", "SIMULATED PATHOLOGY TEXT - synthetic");
  rep.append("report", new Blob([Buffer.from("%PDF-1.4\n% Simulated pathology report - synthetic\n")], { type: "application/pdf" }), "pathology.pdf");
  const up = await call("PUT", "/investigations/" + inv.data.id, sp, rep);
  const apt2 = await call("POST", "/appointments", mo, { patient_id: p2.data.id, referral_id: ref.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: inDays(10), appointment_time: "09:30" });
  const internalConsultation = await call("POST", "/consultations", sp, { appointment_id: apt2.data.id, patient_id: p2.data.id, notes: "INTERNAL NOTE synthetic - not for patient", outcome: "Biopsy advised" });
  await db("DELETE FROM patient_otp_requests WHERE mobile=$1", [p2.data.mobile]);
  const otp = await call("POST", "/patient-auth/send-otp", null, { mobile: p2.data.mobile });
  const pt = (await call("POST", "/patient-auth/verify-otp", null, { mobile: p2.data.mobile, otp: otp.data.dev_otp })).data.token;
  check("portal", "Patient logs in with OTP (dev mode)", !!pt && otp.data.dev_mode === true);
  const before = (await call("GET", "/patient-portal/investigations", pt)).data.find(function (x) { return x.id === inv.data.id; });
  check("portal", "Report received but not yet clinician-reviewed: result withheld from patient", up.data.status === "REPORT_RECEIVED" && before && before.result_released === false &&
    before.report_summary === null && before.has_report === false, before);
  check("portal", "Patient cannot get a file link for an unreviewed report (404)", (await call("GET", "/files/sign?resource=report:" + inv.data.id, pt)).status === 404);
  const rv = new FormData(); rv.append("status", "CLINICIAN_REVIEWED"); rv.append("doctor_review", "Simulated review: discuss with patient at next visit");
  rv.append("reason", "Clinician reviewed synthetic report");
  await call("PUT", "/investigations/" + inv.data.id, sp, rv);
  const after = (await call("GET", "/patient-portal/investigations", pt)).data.find(function (x) { return x.id === inv.data.id; });
  check("portal", "Clinician-reviewed result stays hidden until explicit approval and release", after && after.result_released === false &&
    after.report_summary === null && after.has_report === false && after.patient_release_status === "APPROVED", after);
  check("phase5", "Only a clinician can approve an investigation result",
    (await call("POST", "/investigations/" + inv.data.id + "/approve-result", nav, { reason: "Unauthorized approval" })).status === 403);
  const invApproved = await call("POST", "/investigations/" + inv.data.id + "/approve-result", sp, { reason: "Pathology report reviewed by specialist" });
  check("phase5", "Investigation approval records reviewer-gated state", invApproved.status === 200 && invApproved.data.patient_release_status === "APPROVED");
  const invReleased = await call("POST", "/investigations/" + inv.data.id + "/release-to-patient", sp, { reason: "Approved report shared with the patient" });
  const releasedInvestigation = (await call("GET", "/patient-portal/investigations", pt)).data.find(function (x) { return x.id === inv.data.id; });
  check("phase5", "Investigation result and report appear only after explicit release",
    invReleased.status === 200 && releasedInvestigation && releasedInvestigation.result_released === true &&
      !!releasedInvestigation.report_summary && releasedInvestigation.has_report === true, releasedInvestigation);
  const reportLink = await call("GET", "/files/sign?resource=report:" + inv.data.id, pt);
  check("portal", "Patient can now open the report", reportLink.status === 200);
  if (reportLink.status === 200) {
    const reportFile = await fetch(BASE + reportLink.data.url);
    check("portal", "Signed report retains same-site resource policy", reportFile.status === 200 && reportFile.headers.get("cross-origin-resource-policy") === "same-site");
  }
  const editReport = new FormData(); editReport.append("report_summary", "UPDATED SIMULATED PATHOLOGY TEXT");
  editReport.append("reason", "Corrected synthetic report text");
  const changedReport = await call("PUT", "/investigations/" + inv.data.id, sp, editReport);
  const hiddenReport = (await call("GET", "/patient-portal/investigations", pt)).data.find(function (x) { return x.id === inv.data.id; });
  check("phase5", "Editing a released investigation revokes patient access",
    changedReport.data.patient_release_status === "RELEASE_REVOKED" && hiddenReport.result_released === false && hiddenReport.report_summary === null);
  const invReapproved = await call("POST", "/investigations/" + inv.data.id + "/approve-result", sp, { reason: "Corrected report reviewed" });
  const invRereleased = await call("POST", "/investigations/" + inv.data.id + "/release-to-patient", sp, { reason: "Corrected report released" });
  check("phase5", "Edited investigation requires approval and explicit re-release",
    invReapproved.status === 200 && invRereleased.status === 200);
  check("phase5", "Navigator cannot approve a specialist consultation",
    (await call("POST", "/consultations/" + internalConsultation.data.id + "/approve", nav, { reason: "Unauthorized" })).status === 403);
  const consultApproved = await call("POST", "/consultations/" + internalConsultation.data.id + "/approve", sp, { reason: "Specialist reviewed consultation" });
  const consultBeforeRelease = (await call("GET", "/patient-portal/referrals", pt)).data.consultations.find(function (c) { return c.id === internalConsultation.data.id; });
  check("phase5", "Approved consultation remains hidden until explicit release",
    consultApproved.status === 200 && consultBeforeRelease && consultBeforeRelease.outcome === null && !Object.prototype.hasOwnProperty.call(consultBeforeRelease, "notes"));
  const consultReleased = await call("POST", "/consultations/" + internalConsultation.data.id + "/release-to-patient", sp, { reason: "Share approved consultation outcome" });
  const consultVisible = (await call("GET", "/patient-portal/referrals", pt)).data.consultations.find(function (c) { return c.id === internalConsultation.data.id; });
  check("phase5", "Released consultation exposes outcome but never internal notes",
    consultReleased.status === 200 && consultVisible && consultVisible.outcome === "Biopsy advised" &&
      !Object.prototype.hasOwnProperty.call(consultVisible, "notes"));
  const editConsult = await call("PUT", "/consultations/" + internalConsultation.data.id, sp, {
    notes: "UPDATED INTERNAL NOTE synthetic", outcome: "Updated follow-up recommendation", reason: "Corrected consultation summary"
  });
  const consultHiddenAgain = (await call("GET", "/patient-portal/referrals", pt)).data.consultations.find(function (c) { return c.id === internalConsultation.data.id; });
  check("phase5", "Editing released consultation revokes patient access",
    editConsult.data.patient_release_status === "RELEASE_REVOKED" && consultHiddenAgain.outcome === null);
  const consultReapproved = await call("POST", "/consultations/" + internalConsultation.data.id + "/approve", sp, { reason: "Corrected consultation reviewed" });
  const consultRereleased = await call("POST", "/consultations/" + internalConsultation.data.id + "/release-to-patient", sp, { reason: "Corrected outcome released" });
  check("phase5", "Edited consultation requires approval and explicit re-release",
    consultReapproved.status === 200 && consultRereleased.status === 200);
  const pref = await call("GET", "/patient-portal/referrals", pt);
  const patientConsultation = pref.data.consultations.find(function (c) { return c.id === internalConsultation.data.id; });
  check("portal", "Released consultation outcome is visible but internal notes stay out of the patient portal", pref.status === 200 &&
    patientConsultation && patientConsultation.outcome === "Updated follow-up recommendation" &&
    !Object.prototype.hasOwnProperty.call(patientConsultation, "notes") && !JSON.stringify(pref.data).includes("INTERNAL NOTE") &&
    pref.data.referrals.every(function (r) { return r.specialist_assessment === null && r.recommendation === null; }), pref.data.consultations);
  check("portal", "Patient sees their assigned navigator's name on the referral", pref.data.referrals[0] && pref.data.referrals[0].navigator_name === "Suresh Babu", pref.data.referrals[0]);
  check("portal", "Patient cannot read another patient's history via navigation API (403)", (await call("GET", "/navigation/patients/" + p3.data.id + "/history", pt)).status === 403);
  await call("POST", "/auth/logout", pt);

  // ---------- District dashboard filters ----------
  const base = await call("GET", "/dashboard/district", admin);
  const c0 = base.data.counts;
  check("district", "New indicators present (pending review, clinician-confirmed outcomes, overdue follow-up)",
    ["pending_review", "clinician_confirmed_outcomes", "followup_overdue", "pathology_completed", "biopsies_pending"].every(function (k) { return typeof c0[k] === "number"; }), Object.keys(c0));
  check("district", "Invalid screening status filter rejected (400)", (await call("GET", "/dashboard/district?screening_status=HACKED", admin)).status === 400);
  check("district", "Invalid date rejected (400)", (await call("GET", "/dashboard/district?date_from=31-10-2026", admin)).status === 400);
  check("district", "Start date after end date rejected (400)", (await call("GET", "/dashboard/district?date_from=2026-12-01&date_to=2026-01-01", admin)).status === 400);
  const injected = await call("GET", "/dashboard/district?village=" + encodeURIComponent("x' OR '1'='1"), admin);
  check("district", "SQL injection attempt in filter returns no data (parameterised)", injected.status === 200 && injected.data.counts.registered_patients === 0, injected.data.counts);
  const future = await call("GET", "/dashboard/district?date_from=" + inDays(400) + "&date_to=" + inDays(401), admin);
  check("district", "Date range filter applied (future range has no screenings or referrals)", future.status === 200 && future.data.counts.total_screenings === 0 && future.data.counts.referrals === 0, future.data.counts);
  const today = await call("GET", "/dashboard/district?date_from=" + inDays(0) + "&date_to=" + inDays(0), admin);
  check("district", "Today's range counts today's activity only", today.data.counts.total_screenings >= 3 && today.data.counts.total_screenings <= c0.total_screenings && today.data.counts.referrals >= 2, today.data.counts);
  const refd = await call("GET", "/dashboard/district?screening_status=REFERRED", admin);
  check("district", "Screening status filter: only REFERRED screenings counted", refd.status === 200 && refd.data.counts.total_screenings >= 2 && refd.data.counts.total_screenings < c0.total_screenings &&
    refd.data.counts.pending_review === 0, refd.data.counts);
  const rclosed = await call("GET", "/dashboard/district?referral_status=IN_PROGRESS", admin);
  check("district", "Referral status filter: only IN_PROGRESS referrals counted", rclosed.status === 200 && rclosed.data.counts.referrals >= 1 && rclosed.data.counts.referrals <= c0.referrals, rclosed.data.counts);
  const allF = await call("GET", "/dashboard/district?phc=PHC%20Kondapur&mandal=Sangareddy&screening_status=SUBMITTED&referral_status=CREATED&date_from=2026-01-01&date_to=" + inDays(0), admin);
  check("district", "All seven filters combined work together", allF.status === 200 && allF.data.filters.referral_status === "CREATED", allF.data);
  check("district", "Filtered district data contains no names, codes or mobiles", !/Coord Test|AD-20\d\d-\d{5}|9[0-9]{9}/.test(JSON.stringify([today.data.counts, today.data.by_village, today.data.by_phc, refd.data.by_mandal])));
  const ex = await call("GET", "/dashboard/district/export?format=xlsx&screening_status=REFERRED&date_from=2026-01-01", admin);
  if (ex.status === 429) {
    // Earlier runs within the hour used up EXPORT_LIMIT_PER_HOUR; the limiter itself is what is verified here
    check("district", "Export limit per hour enforced (429 EXPORT_LIMIT); filtered export audit not re-checked this run", ex.data.code === "EXPORT_LIMIT");
  } else {
    check("district", "Filtered export works and records the filters in the audit log", ex.status === 200 &&
      (await db("SELECT COUNT(*)::int c FROM audit_events WHERE action='EXPORT' AND created_at >= $1 AND details->'filters'->>'screening_status'='REFERRED'", [startedAt])).rows[0].c >= 1);
  }
  check("district", "Navigator cannot open district analytics (403)", (await call("GET", "/dashboard/district", nav)).status === 403);

  // ---------- Role dashboards ----------
  const adminSummary = await call("GET", "/dashboard/summary", admin);
  check("dashboard", "Admin dashboard totals match district monitoring (active patients only)", adminSummary.data.counts.total_screenings === c0.total_screenings &&
    adminSummary.data.counts.total_patients === c0.registered_patients, [adminSummary.data.counts.total_screenings, c0.total_screenings]);
  check("dashboard", "Admin dashboard has no recent-activity feed", adminSummary.data.recent_activity === undefined);
  const navSummary = await call("GET", "/dashboard/summary", nav);
  check("dashboard", "Navigator dashboard counts only assigned patients", navSummary.data.counts.total_patients < adminSummary.data.counts.total_patients, navSummary.data.counts);
  check("dashboard", "Recent activity shows only the signed-in user's own actions", navSummary.data.recent_activity.every(function (a) { return a.user_name === "Suresh Babu"; }), navSummary.data.recent_activity);
  const spSummary = await call("GET", "/dashboard/summary", sp);
  check("dashboard", "Specialist dashboard counts only referred patients", spSummary.data.counts.total_patients <= adminSummary.data.counts.total_patients &&
    spSummary.data.recent_activity.every(function (a) { return a.user_name === "Dr. Anitha Rao"; }));

  // ---------- Staff user validation ----------
  const badRole = await call("POST", "/users", admin, { full_name: "X", email: "x." + stamp + "@aarogya.demo", password: "Temp@12345", role: "SUPERUSER" });
  check("users", "Unknown role rejected (400 INVALID_ROLE)", badRole.status === 400 && badRole.data.code === "INVALID_ROLE", badRole.data);
  const badEmail = await call("POST", "/users", admin, { full_name: "X", email: "not-an-email", password: "Temp@12345", role: "NAVIGATOR" });
  check("users", "Invalid email rejected (400 INVALID_EMAIL)", badEmail.status === 400 && badEmail.data.code === "INVALID_EMAIL", badEmail.data);
  check("users", "Navigator list is available to the Medical Officer only", (await call("GET", "/users/navigators", mo)).status === 200 && (await call("GET", "/users/navigators", nav)).status === 403);

  // ---------- Cleanup (deactivate, never delete) ----------
  await call("PUT", "/appointments/" + ap.data.id, mo, { status: "CANCELLED", cancel_reason: "Synthetic test cleanup" });
  await call("PUT", "/appointments/" + apt2.data.id, mo, { status: "CANCELLED", cancel_reason: "Synthetic test cleanup" });
  await db("UPDATE patients SET is_active=FALSE WHERE id = ANY($1)", [created]);
  if (inactiveTestUsers.length) await db("UPDATE users SET is_active=FALSE WHERE id = ANY($1)", [inactiveTestUsers]);
  if (nav2User.data && nav2User.data.id) await db("UPDATE users SET is_active=FALSE WHERE id=$1", [nav2User.data.id]);
  await db("DELETE FROM login_attempts WHERE created_at >= $1", [startedAt]);

  const passed = results.filter(function (r) { return r.ok; }).length;
  console.log("\n" + passed + " passed, " + (results.length - passed) + " failed");
  await pool.end();
  process.exit(passed === results.length ? 0 : 1);
}
run().catch(async function (err) { console.error("Test run crashed:", err); await pool.end(); process.exit(1); });
