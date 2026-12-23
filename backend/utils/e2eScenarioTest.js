// Mandatory end-to-end demonstration (synthetic): a 46-year-old patient from G. Madugula with a persistent white
// cheek patch and a tobacco-chewing history, taken through all 20 steps via the real API, demo AI stub and PostgreSQL.
// Prerequisites: API running, `node demo-ai/server.js` running, PATIENT_OTP_DEV_MODE=true. Usage: npm run test:e2e
// Browser-only parts (Telugu UI, camera, live video media, PWA offline mode) are verified separately in the browser.
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const crypto = require("crypto");
const { pool } = require("../config/db");
const { demoOral } = require("./syntheticImage");

const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
const steps = [];
function step(n, name, ok, detail) {
  steps.push({ n: n, name: name, ok: !!ok });
  console.log((ok ? "PASS" : "FAIL") + "  Step " + String(n).padStart(2) + "  " + name + (detail ? "  (" + detail + ")" : ""));
}
async function call(method, url, token, body) {
  const headers = {};
  if (token && typeof token === "object") {
    if (token.auth) headers.Authorization = "Bearer " + token.auth;
    if (token.meetingToken) headers["X-Video-Meeting-Token"] = token.meetingToken;
  } else if (token) headers.Authorization = "Bearer " + token;
  const isForm = body instanceof FormData;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + url, { method: method, headers: headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  let data = null; try { data = await res.json(); } catch (e) { /* binary */ }
  return { status: res.status, data: data };
}
const login = async function (e) { return (await call("POST", "/auth/login", null, { email: e, password: "Demo@123" })).data.token; };
const sha = function (b) { return crypto.createHash("sha256").update(b).digest("hex"); };
async function findAvailableSlot(token, hospital, startOffset) {
  for (let offset = startOffset; offset <= 365; offset++) {
    const date = new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
    const result = await call("GET", "/appointments/slots?hospital=" + encodeURIComponent(hospital) + "&date=" + date, token);
    if (result.status === 200 && Array.isArray(result.data) && result.data.length) {
      return { date: date, time: result.data[0], offset: offset };
    }
  }
  return null;
}

async function run() {
  const hw = await login("worker@aarogya.demo"), admin = await login("admin@aarogya.demo"), nav = await login("navigator@aarogya.demo"), sp = await login("specialist@aarogya.demo");
  const before = (await call("GET", "/dashboard/district", admin)).data.counts;
  const n = Date.now() % 100000;
  const mobile = "95" + String(n).padStart(8, "0");

  // 1. Register in Telugu (name stored as entered, in Telugu script)
  const p = await call("POST", "/patients", hw, { full_name: "సింథటిక్ రోగి " + n, age: 46, gender: "FEMALE", mobile: mobile, village: "G. Madugula", mandal: "G. Madugula",
    medical_history: "Synthetic demo record", client_uuid: crypto.randomUUID() });
  step(1, "Register patient (Telugu name, G. Madugula, age 46)", p.status === 201 && p.data.full_name.startsWith("సింథటిక్"), p.data.patient_code);
  const pid = p.data.id;

  // 2. Consent (all purposes, Telugu consent form)
  const c = await call("POST", "/patients/" + pid + "/consents", hw, { purposes: ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"], language: "te", version: "AD-CONSENT-2026.1" });
  step(2, "Record consent for 4 purposes (te, versioned)", c.status === 201 && Object.values(c.data.status).every(Boolean));

  // 3. Symptoms and exposure history
  const s = await call("POST", "/screenings", hw, { patient_id: pid, client_uuid: crypto.randomUUID() });
  const h = await call("PUT", "/screenings/" + s.data.id + "/habits", hw, { habits: [{ habit: "TOBACCO_CHEWING", duration_years: 15, frequency: "Daily" }], notes: "Keeps tobacco quid in left cheek" });
  const sy = await call("PUT", "/screenings/" + s.data.id + "/symptoms", hw, { symptoms: [{ symptom: "WHITE_PATCHES", duration_weeks: 10, notes: "Persistent white patch, left cheek" }] });
  step(3, "Exposure history (tobacco chewing) and symptoms (white patch) saved", s.status === 201 && h.status === 200 && sy.status === 200);

  // 4. Permitted demonstration images (synthetic)
  const good = demoOral(640, 480), blur = demoOral(640, 480, { blur: true });
  const form = function (buf, extra) { const f = new FormData(); Object.keys(extra).forEach(function (k) { f.append(k, typeof extra[k] === "string" ? extra[k] : JSON.stringify(extra[k])); }); f.append("image", new Blob([buf], { type: "image/png" }), "demo.png"); return f; };
  const i1 = await call("POST", "/screenings/" + s.data.id + "/images", hw, form(good, { oral_view: "INNER_CHEEK", body_site: "BUCCAL_MUCOSA_LEFT", annotation: { x: 0.6, y: 0.5, note: "white patch" },
    quality_status: "ACCEPTABLE", quality_flags: [], sha256: sha(good), client_uuid: crypto.randomUUID() }));
  const i2 = await call("POST", "/screenings/" + s.data.id + "/images", hw, form(blur, { oral_view: "TONGUE", body_site: "TONGUE_DORSUM", quality_status: "ACCEPTABLE", quality_flags: ["BLURRED"], sha256: sha(blur) }));
  step(4, "Accept a suitable demonstration image and reject the blurred image", i1.status === 201 &&
    i1.data.sha256 === sha(good) && i1.data.annotation.note === "white patch" &&
    i2.status === 422 && i2.data.code === "IMAGE_NOT_SUITABLE" && i2.data.flags.includes("BLURRED"));

  // 5. Image quality checks
  step(5, "Quality checks accept only the good image and do not persist a poor image", i1.data.quality_status === "ACCEPTABLE" && i2.status === 422);

  // 6-7. Configured AI service and stored provider response
  const an = await call("POST", "/screenings/" + s.data.id + "/analyze", hw);
  const a1 = an.data.analyses.find(function (x) { return x.image_id === i1.data.id; });
  step(6, "Only the accepted image is submitted to the configured AI service", a1 && a1.status === "SUCCESS" &&
    an.data.analyses.length === 1 && i2.status === 422, a1 && a1.outcome);
  step(7, "Provider response and reported model metadata stored", a1 && a1.provider && a1.model_version &&
    !Object.prototype.hasOwnProperty.call(a1, "raw_response") && a1.structured_output && a1.structured_output.outcome === a1.outcome &&
    !!(await pool.query("SELECT raw_response FROM ai_analyses WHERE id=$1", [a1.id])).rows[0].raw_response);
  await call("POST", "/screenings/" + s.data.id + "/submit", hw);

  // 8-10. Medical Officer independent review and signed decision
  const mo = await login("officer@aarogya.demo");
  step(8, "Login as Medical Officer", !!mo);
  const caseView = await call("GET", "/screenings/" + s.data.id, mo);
  step(9, "MO opens the case without raw provider response (AI shown separately)", caseView.status === 200 &&
    caseView.data.reviews.length === 0 && caseView.data.ai_analyses.length >= 1 &&
    caseView.data.ai_analyses.every(function (analysis) { return !Object.prototype.hasOwnProperty.call(analysis, "raw_response"); }));
  const decision = a1.outcome === "SUSPICIOUS_FOR_REVIEW" ? "AGREE_WITH_AI" : "DISAGREE_WITH_AI";
  const rv = await call("POST", "/screenings/" + s.data.id + "/review", mo, {
    decision: decision, decision_reason: "Clinical review of submitted screening and AI advisory",
    clinical_impression: "SUSPICIOUS", observations: "Non-scrapable white patch, left buccal mucosa, 2 x 1.5 cm (simulated)", is_urgent: false, signed_name: "Dr. Ravi Kumar"
  });
  step(10, "Signed clinical decision recorded independently of AI", rv.status === 201 && rv.data.signed_name === "Dr. Ravi Kumar", decision);

  // 11. Specialist referral
  const ref = await call("POST", "/referrals", mo, { patient_id: pid, screening_id: s.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "Persistent white patch with tobacco chewing (simulated)", priority: "HIGH" });
  const hc = await call("POST", "/referrals/" + ref.data.id + "/confirm-hospital", nav, { hospital_reference: "DH-" + n });
  step(11, "Specialist referral created and hospital confirmed", ref.status === 201 && hc.data.status === "ACCEPTED");

  // 12. Physical appointment
  const physicalSlot = await findAvailableSlot(nav, "District Hospital Sangareddy", 5);
  if (!physicalSlot) throw new Error("No available synthetic physical appointment slot found within 365 days");
  const date = physicalSlot.date;
  const ap = await call("POST", "/appointments", nav, { patient_id: pid, referral_id: ref.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: physicalSlot.date, appointment_time: physicalSlot.time, mode: "IN_PERSON" });
  const apc = ap.status === 201 ? await call("PUT", "/appointments/" + ap.data.id, nav, { status: "CONFIRMED" }) : { status: 0, data: {} };
  const rem = ap.status === 201
    ? await call("POST", "/reminders", nav, { appointment_id: ap.data.id, channel: "PHONE_CALL", language: "te" })
    : { status: 0, data: {} };
  step(12, "Physical specialist appointment booked, confirmed, Telugu reminder recorded", apc.data.status === "CONFIRMED" && rem.status === 201);

  // 13. Two-party video consultation (access control + signalling; media verified in the browser)
  const videoSlot = await findAvailableSlot(nav, "District Hospital Sangareddy", physicalSlot.offset + 1);
  if (!videoSlot) throw new Error("No available synthetic video appointment slot found within 365 days");
  const vap = await call("POST", "/appointments", nav, { patient_id: pid, referral_id: ref.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: videoSlot.date, appointment_time: videoSlot.time, mode: "VIDEO" });
  if (vap.status === 201) await call("PUT", "/appointments/" + vap.data.id, nav, { status: "CONFIRMED" });
  await pool.query("DELETE FROM patient_otp_requests WHERE mobile=$1", [mobile]);
  const otp = await call("POST", "/patient-auth/send-otp", null, { mobile: mobile });
  const pt = (await call("POST", "/patient-auth/verify-otp", null, { mobile: mobile, otp: otp.data.dev_otp })).data.token;
  const appointmentId = vap.status === 201 && vap.data && vap.data.id;
  const hostA = appointmentId ? await call("POST", "/video/" + appointmentId + "/session", sp) : { status: 0, data: {} };
  const guestA = appointmentId ? await call("POST", "/video/" + appointmentId + "/session", pt) : { status: 0, data: {} };
  const hwA = appointmentId ? await call("GET", "/video/" + appointmentId + "/access", hw) : { status: 0, data: {} };
  const hostMeeting = { auth: sp, meetingToken: hostA.data.meeting_token };
  const guestMeeting = { auth: pt, meetingToken: guestA.data.meeting_token };
  if (appointmentId) {
    await call("POST", "/video/" + appointmentId + "/signal", hostMeeting, { type: "join", payload: null });
    await call("POST", "/video/" + appointmentId + "/signal", guestMeeting, { type: "join", payload: null });
    await call("POST", "/video/" + appointmentId + "/signal", hostMeeting, { type: "offer", payload: { type: "offer", sdp: "v=0 synthetic" } });
  }
  const offerAfterJoin = appointmentId ? await call("GET", "/video/" + appointmentId + "/signal?after=0", guestMeeting) : { status: 0, data: [] };
  if (appointmentId) await call("POST", "/video/" + appointmentId + "/signal", guestMeeting, { type: "answer", payload: { type: "answer", sdp: "v=0 synthetic" } });
  const answerAfterJoin = appointmentId ? await call("GET", "/video/" + appointmentId + "/signal?after=0", hostMeeting) : { status: 0, data: [] };
  const endedVideo = appointmentId ? await call("POST", "/video/" + appointmentId + "/session/end", hostMeeting, {}) : { status: 0, data: {} };
  const cons = appointmentId ? await call("POST", "/consultations", sp, { appointment_id: appointmentId, patient_id: pid, notes: "Video consultation (simulated): lesion discussed, biopsy advised", outcome: "Biopsy advised", is_demo_call: true, mark_completed: true }) : { status: 0, data: {} };
  step(13, "Video consultation: only specialist + patient admitted, signalling exchanged, notes saved",
    hostA.data.side === "host" && guestA.data.side === "guest" && hwA.status === 403 &&
    offerAfterJoin.data.some(function (m) { return m.type === "offer"; }) && answerAfterJoin.data.some(function (m) { return m.type === "answer"; }) &&
    endedVideo.status === 200 && cons.status === 201 && cons.data.is_demo_call === true);
  const portalBeforeRelease = await call("GET", "/patient-portal/referrals", pt);
  step(13.1, "Patient portal hides unreleased specialist and consultation details", portalBeforeRelease.status === 200 &&
    portalBeforeRelease.data.consultations.some(function (c) { return c.id === cons.data.id && c.outcome === null && !Object.prototype.hasOwnProperty.call(c, "notes"); }) &&
    portalBeforeRelease.data.referrals.filter(function (r) { return r.id === ref.data.id; })
      .every(function (r) { return r.specialist_assessment === null && r.recommendation === null; }));
  const assess = await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp,
    { specialist_assessment: "Synthetic specialist assessment", recommendation: "Synthetic follow-up recommendation", reason: "Specialist assessment completed after case review" });
  const approveConsult = await call("POST", "/consultations/" + cons.data.id + "/approve", sp, { reason: "Specialist reviewed the consultation" });
  const relReferral = await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp, { reason: "Assessment approved for patient access" });
  const relConsult = await call("POST", "/consultations/" + cons.data.id + "/release-to-patient", sp, { reason: "Consultation outcome approved for patient access" });
  const portalAfterRelease = await call("GET", "/patient-portal/referrals", pt);
  step(13.2, "Assigned specialist can approve and explicitly release referral and consultation details", assess.status === 200 && approveConsult.status === 200 &&
    relReferral.status === 200 && relConsult.status === 200 &&
    portalAfterRelease.data.consultations.some(function (c) { return c.id === cons.data.id; }) &&
    portalAfterRelease.data.referrals.some(function (r) { return r.id === ref.data.id && r.specialist_assessment === "Synthetic specialist assessment"; }));
  const editedReferral = await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, {
    specialist_assessment: "Synthetic specialist assessment", recommendation: "Updated synthetic follow-up recommendation",
    reason: "Updated recommendation after review"
  });
  const portalAfterEdit = await call("GET", "/patient-portal/referrals", pt);
  const reApprove = await call("POST", "/referrals/" + ref.data.id + "/approve-result", sp, { reason: "Updated result reviewed" });
  const reRelease = await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp, { reason: "Updated result released" });
  step(13.3, "Editing released referral text revokes release until explicitly re-released",
    editedReferral.status === 200 && portalAfterEdit.status === 200 && portalAfterEdit.data.referrals.some(function (r) {
      return r.id === ref.data.id && !r.patient_released_at && r.specialist_assessment === null && r.recommendation === null;
    }) && reApprove.status === 200 && reRelease.status === 200);

  // 14. Biopsy order and simulated pathology report
  const inv = await call("POST", "/investigations", sp, { patient_id: pid, referral_id: ref.data.id, investigation_type: "Incisional biopsy", next_action: "Collect sample at district hospital" });
  await call("PUT", "/investigations/" + inv.data.id, nav, { status: "SCHEDULED" });
  await call("PUT", "/investigations/" + inv.data.id, sp, { status: "SAMPLE_COLLECTED", sample_collection_date: date });
  const rf = new FormData(); rf.append("report_summary", "SIMULATED PATHOLOGY: leukoplakia with mild epithelial dysplasia. Not a real report.");
  rf.append("report", new Blob([Buffer.from("%PDF-1.4\n% Simulated pathology report - synthetic demonstration\n")], { type: "application/pdf" }), "pathology.pdf");
  const up = await call("PUT", "/investigations/" + inv.data.id, sp, rf);
  step(14, "Biopsy ordered, sample collected, simulated pathology report uploaded", up.data.status === "REPORT_RECEIVED");

  // 15. Clinician-reviewed simulated result
  const rv2 = new FormData(); rv2.append("status", "CLINICIAN_REVIEWED"); rv2.append("doctor_review", "Simulated: mild dysplasia; excision and 3-monthly follow-up");
  rv2.append("reason", "Specialist reviewed the synthetic pathology report");
  const crv = await call("PUT", "/investigations/" + inv.data.id, sp, rv2);
  const releaseInv = await call("POST", "/investigations/" + inv.data.id + "/release-to-patient", sp, { reason: "Reviewed synthetic result shared with patient" });
  const dx = await call("POST", "/outcomes/diagnoses", sp, { patient_id: pid, referral_id: ref.data.id, investigation_id: inv.data.id, category: "CLINICIAN_ASSESSED_PRECANCER", summary: "Simulated OPMD (leukoplakia with mild dysplasia)" });
  const ca = await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, {
    specialist_assessment: "Simulated: leukoplakia with mild dysplasia", recommendation: "Excision; quit tobacco; review in 3 months",
    reason: "Final specialist assessment after pathology review"
  });
  const finalApprove = await call("POST", "/referrals/" + ref.data.id + "/approve-result", sp, { reason: "Final assessment reviewed" });
  const finalRelease = await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp, { reason: "Final assessment released to patient" });
  step(15, "Clinician-reviewed result is explicitly released; simulated diagnosis and referral recorded",
    crv.data.status === "CLINICIAN_REVIEWED" && releaseInv.status === 200 && dx.status === 201 && dx.data.is_simulated &&
      ca.data.status === "COMPLETED" && finalApprove.status === 200 && finalRelease.status === 200);

  // 16. Navigator follow-up
  const task = await call("POST", "/navigation", nav, { patient_id: pid, referral_id: ref.data.id, task_type: "TREATMENT_LINKAGE", due_date: date, notes: "Link to excision at district hospital" });
  const att = await call("POST", "/navigation/" + task.data.id + "/attempts", nav, { channel: "PHONE", outcome: "REACHED", notes: "Patient agreed (simulated)" });
  const tr = await call("POST", "/outcomes/treatments", nav, { patient_id: pid, referral_id: ref.data.id, diagnosis_id: dx.data.id, status: "STARTED", facility: "District Hospital Sangareddy", started_on: date, next_followup_date: date });
  step(16, "Navigator follow-up assigned, contact logged, treatment initiation linked", task.status === 201 && att.status === 201 && tr.status === 201);

  // 17. Longitudinal record
  const hist = (await call("GET", "/patients/" + pid + "/history", mo)).data.map(function (x) { return x.type; });
  const need = ["REGISTRATION", "CONSENT", "SCREENING", "PHOTO", "AI_ANALYSIS", "MO_REVIEW", "REFERRAL", "APPOINTMENT", "CONSULTATION", "DIAGNOSTIC", "DIAGNOSIS", "TREATMENT", "FOLLOW_UP", "CONTACT_ATTEMPT", "REMINDER"];
  step(17, "Longitudinal patient record contains every stage", need.every(function (t) { return hist.includes(t); }), need.filter(function (t) { return !hist.includes(t); }).join(",") || "all " + need.length);

  // 18. District dashboard
  const after = (await call("GET", "/dashboard/district", admin)).data.counts;
  step(18, "District dashboard statistics updated", after.total_screenings === before.total_screenings + 1 && after.referrals === before.referrals + 1 &&
    after.treatment_linked >= before.treatment_linked + 1 && after.pathology_completed >= before.pathology_completed + 1,
    "screenings " + before.total_screenings + "->" + after.total_screenings + ", referrals " + before.referrals + "->" + after.referrals);

  // 19. Role restrictions and audit logs
  const blocked = [(await call("POST", "/screenings/" + s.data.id + "/review", hw, { decision: "DEFER", signed_name: "x" })).status,
    (await call("GET", "/patients/" + pid, admin)).status, (await call("POST", "/outcomes/diagnoses", nav, { patient_id: pid, category: "CLINICAL_SUSPICION" })).status,
    (await call("GET", "/patients", pt)).status];
  const audit = (await call("GET", "/dashboard/audit?limit=500", admin)).data.events.filter(function (e) { return (e.entity === "patients" && e.entity_id === pid); });
  step(19, "Role restrictions enforced (403s) and audit log shows create/consent/view/diagnosis events",
    blocked.every(function (x) { return x === 403; }) && ["CREATE", "CONSENT", "VIEW", "DIAGNOSIS"].every(function (a) { return audit.some(function (e) { return e.action === a; }); }), "statuses " + blocked.join(","));

  // 20. Offline registration and synchronisation (server side: idempotent replay)
  const cu = crypto.randomUUID();
  const off = { full_name: "ఆఫ్‌లైన్ రోగి " + n, age: 39, gender: "MALE", mobile: "94" + String(n).padStart(8, "0"), village: "G. Madugula", client_uuid: cu };
  const r1 = await call("POST", "/patients", hw, off), r2 = await call("POST", "/patients", hw, off);
  step(20, "Offline registration synced once; retried sync does not duplicate", r1.status === 201 && r2.status === 200 && r2.data.id === r1.data.id);

  await call("POST", "/auth/logout", pt);
  const passed = steps.filter(function (x) { return x.ok; }).length;
  console.log("\n" + passed + "/" + steps.length + " steps passed. Patient: " + p.data.patient_code + " (synthetic)");
  await pool.end();
  process.exit(passed === steps.length ? 0 : 1);
}
run().catch(async function (err) { console.error("Scenario crashed:", err); await pool.end(); process.exit(1); });
