// End-to-end API smoke test. Start the server first (npm start), then: npm test
// Uses only synthetic data. Prints PASS/FAIL for every check that actually ran.
const fs = require("fs");
const { demoOral } = require("./syntheticImage");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
let passed = 0, failed = 0;

function check(name, ok, extra) {
  if (ok) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name + (extra ? "  -> " + JSON.stringify(extra) : "")); }
}

async function call(method, url, token, body, isForm) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + url, { method: method, headers: headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  let data = null; try { data = await res.json(); } catch (e) {}
  return { status: res.status, data: data };
}
async function login(email) { return (await call("POST", "/auth/login", null, { email: email, password: "Demo@123" })).data.token; }

async function run() {
  const bad = await call("POST", "/auth/login", null, { email: "worker@aarogya.demo", password: "wrong" });
  check("Wrong password rejected (401)", bad.status === 401);
  const hw = await login("worker@aarogya.demo");
  check("Health Worker login", !!hw);
  check("No token -> 401", (await call("GET", "/patients")).status === 401);

  const stamp = Date.now() % 100000;
  const pdata = { full_name: "Synthetic Test " + stamp, age: 50, gender: "MALE", mobile: "98" + String(stamp).padStart(8, "0"), village: "Kondapur", phc: "PHC Kondapur" };
  const p = await call("POST", "/patients", hw, pdata);
  check("Register synthetic patient", p.status === 201 && /^AD-\d{4}-\d{5}$/.test(p.data.patient_code), p.data);
  check("Duplicate patient blocked (409)", (await call("POST", "/patients", hw, pdata)).status === 409);
  check("Invalid mobile rejected (400)", (await call("POST", "/patients", hw, Object.assign({}, pdata, { mobile: "123" }))).status === 400);
  const pid = p.data.id;

  check("Screening without consent blocked (400)", (await call("POST", "/screenings", hw, { patient_id: pid })).status === 400);
  check("Record consent (4 purposes)", (await call("POST", "/patients/" + pid + "/consents", hw, { consent_given: true, purposes: ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"], language: "en" })).status === 201);
  const s = await call("POST", "/screenings", hw, { patient_id: pid });
  check("Create screening", s.status === 201);
  const sid = s.data.id;
  check("Save habits", (await call("PUT", "/screenings/" + sid + "/habits", hw, { habits: [{ habit: "GUTKHA", duration_years: 8, frequency: "Daily" }] })).status === 200);
  check("Save symptoms", (await call("PUT", "/screenings/" + sid + "/symptoms", hw, { symptoms: [{ symptom: "WHITE_PATCHES", duration_weeks: 3 }] })).status === 200);

  // Invalid image type
  const badForm = new FormData();
  badForm.append("oral_view", "TONGUE");
  badForm.append("image", new Blob(["not an image"], { type: "text/plain" }), "x.txt");
  check("Invalid file type rejected (400)", (await call("POST", "/screenings/" + sid + "/images", hw, badForm, true)).status === 400);

  const form = new FormData();
  form.append("oral_view", "TONGUE");
  form.append("quality_status", "ACCEPTABLE");
  form.append("image", new Blob([demoOral(640, 480)], { type: "image/png" }), "tongue.png");
  const img = await call("POST", "/screenings/" + sid + "/images", hw, form, true);
  check("Upload oral image", img.status === 201, img.data);

  const ai = await call("POST", "/screenings/" + sid + "/analyze", hw);
  check("AI call succeeds, stores structured output, and keeps raw payload private (status " + (ai.data && ai.data.analyses ? ai.data.analyses[0].status : "?") + ")",
    ai.status === 200 && ai.data.analyses.length === 1 && ai.data.analyses[0].status === "SUCCESS" &&
    !Object.prototype.hasOwnProperty.call(ai.data.analyses[0], "raw_response") && !!ai.data.analyses[0].structured_output, ai.data);
  if (ai.data && ai.data.all_failed) console.log("      AI error message: " + ai.data.analyses[0].error_message);
  check("Submit screening", (await call("POST", "/screenings/" + sid + "/submit", hw)).status === 200);

  check("Health Worker cannot sign review (403)", (await call("POST", "/screenings/" + sid + "/review", hw, { decision: "DEFER", signed_name: "x" })).status === 403);
  const mo = await login("officer@aarogya.demo");
  const review = await call("POST", "/screenings/" + sid + "/review", mo, { decision: "NO_AI_REVIEWED", decision_reason: "Clinical review of the submitted image", clinical_impression: "SUSPICIOUS", observations: "White patch lateral tongue", is_urgent: true, signed_name: "Dr. Ravi Kumar" });
  check("Medical Officer review signed", review.status === 201, review.data);
  const ref = await call("POST", "/referrals", mo, { patient_id: pid, screening_id: sid, specialist_id: 3, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "Suspicious white patch", priority: "HIGH" });
  check("Create referral", ref.status === 201);

  const nav = await login("navigator@aarogya.demo");
  const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const appointmentHospital = "District Hospital Sangareddy Smoke " + stamp;
  const slots = await call("GET", "/appointments/slots?hospital=" + encodeURIComponent(appointmentHospital) + "&date=" + date, nav);
  check("Available slots listed", slots.status === 200 && slots.data.length > 0);
  const appt = await call("POST", "/appointments", nav, { referral_id: ref.data.id, patient_id: pid, specialist_id: 3, hospital_name: appointmentHospital, appointment_date: date, appointment_time: slots.data[0], mode: "VIDEO" });
  check("Request appointment", appt.status === 201);
  check("Double-booking same slot blocked (409)", (await call("POST", "/appointments", nav, { patient_id: pid, hospital_name: "District Hospital Sangareddy", appointment_date: date, appointment_time: slots.data[0] })).status === 409);
  check("Confirm appointment", (await call("PUT", "/appointments/" + appt.data.id, nav, { status: "CONFIRMED" })).data.status === "CONFIRMED");

  const sp = await login("specialist@aarogya.demo");
  const cons = await call("POST", "/consultations", sp, { appointment_id: appt.data.id, patient_id: pid, notes: "Demo consultation", outcome: "BIOPSY_ADVISED", mark_completed: true });
  check("Consultation notes saved (demo call)", cons.status === 201);
  const inv = await call("POST", "/investigations", sp, { patient_id: pid, referral_id: ref.data.id, investigation_type: "Incisional Biopsy" });
  check("Biopsy advised", inv.status === 201);
  const rep = new FormData();
  rep.append("report_summary", "SYNTHETIC REPORT - demonstration only");
  rep.append("report", new Blob([fs.readFileSync(path.join(__dirname, "test-image.png"))], { type: "image/png" }), "report.png");
  const upd = await call("PUT", "/investigations/" + inv.data.id, sp, rep, true);
  check("Synthetic pathology report uploaded -> REPORT_RECEIVED", upd.data && upd.data.status === "REPORT_RECEIVED", upd.data);

  const task = await call("POST", "/navigation", nav, { patient_id: pid, referral_id: ref.data.id, task_type: "REMINDER", notes: "Follow-up call" });
  check("Assign follow-up", task.status === 201);
  check("Log contact attempt", (await call("PUT", "/navigation/" + task.data.id, nav, { add_attempt: true, status: "DONE" })).data.contact_attempts === 1);

  const appt2 = await call("POST", "/appointments", nav, { patient_id: pid, hospital_name: "PHC Kondapur", appointment_date: date, appointment_time: "15:00" });
  check("Mark appointment MISSED", (await call("PUT", "/appointments/" + appt2.data.id, nav, { status: "MISSED", missed_reason: "NO_TRANSPORT" })).data.status === "MISSED");

  const hist = await call("GET", "/patients/" + pid + "/history", mo);
  const types = hist.data.map(function (h) { return h.type; });
  check("Timeline has all stages", ["REGISTRATION","CONSENT","SCREENING","PHOTO","AI_ANALYSIS","MO_REVIEW","REFERRAL","APPOINTMENT","CONSULTATION","DIAGNOSTIC","FOLLOW_UP"].every(function (t) { return types.includes(t); }), types);

  const admin = await login("admin@aarogya.demo");
  const dash = await call("GET", "/dashboard/summary", admin);
  check("District dashboard stats", dash.status === 200 && dash.data.counts.total_patients >= 5 && dash.data.counts.missed_appointments >= 1);
  check("Admin sees no identifiable activity feed", dash.data.recent_activity === undefined);
  check("Admin blocked from patient list (403)", (await call("GET", "/patients", admin)).status === 403);
  check("Navigator cannot create referral (403)", (await call("POST", "/referrals", nav, {})).status === 403);
  check("Image file requires auth (401)", (await fetch(BASE + "/images/" + img.data.id + "/file")).status === 401);
  check("Login token in URL is no longer accepted (401)", (await fetch(BASE + "/images/" + img.data.id + "/file?token=" + hw)).status === 401);

  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
}
run().catch(function (err) { console.error("Test run crashed:", err.message); process.exit(1); });
