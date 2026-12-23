// Requirement tests (hackathon section 12) against the running API, its configured AI service and PostgreSQL.
// Prerequisites: API on PORT, AI endpoint configured, PATIENT_OTP_DEV_MODE=true. Usage: npm run test:requirements
// Creates synthetic records only. Records that audit history refers to are deactivated, never deleted.
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { pool } = require("../config/db");
const { demoOral, makePng } = require("./syntheticImage");
const oralApi = require("../services/oralApiService");
const totp = require("./totp");

const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
const results = [];
function safeExtra(value) {
  if (Array.isArray(value)) return value.map(safeExtra);
  if (value && typeof value === "object") {
    const out = {};
    Object.keys(value).forEach(function (key) {
      out[key] = /token|secret|otp|recovery|credential/i.test(key) ? "[redacted]" : safeExtra(value[key]);
    });
    return out;
  }
  return value;
}
function check(area, name, ok, extra) {
  results.push({ area: area, name: name, ok: !!ok });
  console.log((ok ? "PASS  " : "FAIL  ") + "[" + area + "] " + name + (!ok && extra !== undefined ? "  -> " + JSON.stringify(safeExtra(extra)).slice(0, 300) : ""));
}
async function call(method, url, token, body) {
  const headers = {};
  if (token && typeof token === "object") {
    if (token.auth) headers.Authorization = "Bearer " + token.auth;
    if (token.meetingToken) headers["X-Video-Meeting-Token"] = token.meetingToken;
  } else if (token) headers.Authorization = "Bearer " + token;
  const isForm = body instanceof FormData;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(url.startsWith("http") ? url : BASE + url, { method: method, headers: headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const type = res.headers.get("content-type") || "";
  let data = null;
  if (type.includes("json")) data = await res.json(); else data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data: data, headers: res.headers };
}
const db = function (sql, params) { return pool.query(sql, params); };
async function login(email) { return (await call("POST", "/auth/login", null, { email: email, password: "Demo@123" })).data.token; }
function imageForm(buf, fields) {
  const f = new FormData();
  Object.keys(fields || {}).forEach(function (k) { f.append(k, typeof fields[k] === "string" ? fields[k] : JSON.stringify(fields[k])); });
  f.append("image", new Blob([buf], { type: "image/png" }), "photo.png");
  return f;
}
const sha = function (buf) { return crypto.createHash("sha256").update(buf).digest("hex"); };
const ALL = ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"];
const stamp = Date.now() % 1000000;

async function newPatient(hw, extra) {
  const r = await call("POST", "/patients", hw, Object.assign({ full_name: "ReqTest " + stamp + " " + crypto.randomBytes(2).toString("hex"), age: 50, gender: "FEMALE",
    mobile: "97" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0"), village: "Kondapur", phc: "PHC Kondapur" }, extra || {}));
  return r.data;
}

async function run() {
  const startedAt = (await db("SELECT NOW() AS now")).rows[0].now;
  const hw = await login("worker@aarogya.demo"), mo = await login("officer@aarogya.demo"), sp = await login("specialist@aarogya.demo");
  const nav = await login("navigator@aarogya.demo"), admin = await login("admin@aarogya.demo");
  const created = [];

  // ---------- Health ----------
  const health = await call("GET", "/health");
  check("monitoring", "Health check reports database and applied migrations",
    health.status === 200 && health.data.database_connected === true && health.data.migrations_applied === true &&
    health.data.migrations.includes("002_hackathon_requirements.sql"), health.data);
  check("monitoring", "Health check reports AI configuration and actual endpoint reachability",
    health.data.integrations.ai_api.configured === true && health.data.integrations.ai_api.reachable === true, health.data.integrations.ai_api);
  check("monitoring", "Responses carry a request id for log correlation", !!health.headers.get("x-request-id"));

  // ---------- Consent ----------
  const p1 = await newPatient(hw); created.push(p1.id);
  check("consent", "Screening blocked without consent (400 CONSENT_MISSING)", (await call("POST", "/screenings", hw, { patient_id: p1.id })).data.code === "CONSENT_MISSING");
  check("consent", "Consent without purpose rejected", (await call("POST", "/patients/" + p1.id + "/consents", hw, { consent_given: true })).status === 400);
  await call("POST", "/patients/" + p1.id + "/consents", hw, { purposes: ["CLINICAL_EXAMINATION"], language: "te" });
  const partial = await call("POST", "/screenings", hw, { patient_id: p1.id });
  check("consent", "Clinical exam consent alone is not enough (DATA_PROCESSING missing)", partial.status === 400 && partial.data.missing.includes("DATA_PROCESSING"), partial.data);
  await call("POST", "/patients/" + p1.id + "/consents", hw, { purposes: ["DATA_PROCESSING"], language: "te" });
  const s1 = await call("POST", "/screenings", hw, { patient_id: p1.id });
  check("consent", "Screening allowed once exam + data-processing consent exist", s1.status === 201);
  const img0 = await call("POST", "/screenings/" + s1.data.id + "/images", hw, imageForm(demoOral(640, 480), { oral_view: "INNER_CHEEK" }));
  check("consent", "Photo upload blocked without ORAL_PHOTOGRAPHY consent", img0.status === 400 && img0.data.code === "CONSENT_MISSING", img0.data);
  const hist = await call("GET", "/patients/" + p1.id + "/consents", hw);
  const row = hist.data.history[0];
  check("consent", "Consent history stores purpose, language, version, time, recorder", row && row.purpose && row.consent_language === "te" && row.consent_version && row.created_at && row.recorded_by_name, row);
  let blocked = false;
  try { await db("UPDATE consents SET consent_given=FALSE WHERE id=$1", [row.id]); } catch (e) { blocked = /append-only/.test(e.message); }
  check("consent", "Consent rows cannot be silently overwritten (DB trigger)", blocked);
  await call("POST", "/patients/" + p1.id + "/consents", hw, { purposes: ["DATA_PROCESSING"], consent_given: false, language: "en" });
  check("consent", "Withdrawal is a new row and blocks the workflow", (await call("POST", "/screenings", hw, { patient_id: p1.id })).data.code === "CONSENT_MISSING");
  await call("POST", "/patients/" + p1.id + "/consents", hw, { purposes: ALL, language: "en" });

  // ---------- Duplicate registration ----------
  const dup = await call("POST", "/patients", hw, { full_name: p1.full_name, gender: "FEMALE", mobile: p1.mobile, village: "Kondapur" });
  check("registration", "Duplicate patient registration blocked (409)", dup.status === 409);

  // ---------- Image validation ----------
  const sid = s1.data.id;
  const fake = new FormData(); fake.append("oral_view", "TONGUE"); fake.append("image", new Blob([Buffer.from("not really a png file at all".repeat(10))], { type: "image/png" }), "x.png");
  const inv = await call("POST", "/screenings/" + sid + "/images", hw, fake);
  check("image", "Fake PNG (wrong file signature) rejected", inv.status === 400 && inv.data.code === "IMAGE_INVALID", inv.data);
  const small = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(makePng(300, 200, function () { return [200, 120, 120]; }), { oral_view: "TONGUE" }));
  check("image", "Image below minimum dimensions rejected", small.status === 422 && small.data.code === "IMAGE_NOT_SUITABLE" && small.data.flags.includes("RESOLUTION_TOO_LOW"), small.data);
  const wide = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(makePng(1600, 480, function () { return [200, 120, 120]; }), { oral_view: "TONGUE" }));
  check("image", "Invalid aspect ratio (orientation/shape) rejected", wide.status === 422 && wide.data.flags.includes("ASPECT_RATIO_INVALID"), wide.data);
  const truncated = makePng(640, 480, function () { return [200, 120, 120]; }).slice(0, 33);
  const corrupt = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(truncated, { oral_view: "TONGUE" }));
  check("image", "Corrupted image with a valid signature is rejected", corrupt.status === 400 && corrupt.data.code === "IMAGE_INVALID", corrupt.data);
  const goodBuf = demoOral(640, 480);
  const bad = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(goodBuf, { oral_view: "TONGUE", sha256: "0".repeat(64) }));
  check("image", "Checksum mismatch rejected", bad.status === 400 && bad.data.code === "CHECKSUM_MISMATCH");
  const good = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(goodBuf, { oral_view: "INNER_CHEEK", body_site: "BUCCAL_MUCOSA_LEFT",
    annotation: { x: 0.6, y: 0.5, note: "pale patch" }, quality_status: "ACCEPTABLE", quality_flags: [], sha256: sha(goodBuf), client_uuid: crypto.randomUUID() }));
  check("image", "Valid image stored with server SHA-256, size, body site and annotation", good.status === 201 && good.data.sha256 === sha(goodBuf) && good.data.width === 640 && good.data.body_site === "BUCCAL_MUCOSA_LEFT" && good.data.annotation.x === 0.6, good.data);
  const blurBuf = demoOral(640, 480, { blur: true });
  const blur = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(blurBuf, { oral_view: "TONGUE", quality_status: "ACCEPTABLE", quality_flags: ["BLURRED"] }));
  check("image", "Blurred image is rejected even if the client marks it acceptable", blur.status === 422 && blur.data.code === "IMAGE_NOT_SUITABLE" && blur.data.flags.includes("BLURRED"), blur.data);
  const darkBuf = demoOral(640, 480, { dark: true });
  const dark = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(darkBuf, { oral_view: "GUMS", quality_flags: ["TOO_DARK"] }));
  check("image", "Poor lighting (too dark) is rejected server-side", dark.status === 422 && dark.data.flags.includes("TOO_DARK"), dark.data);
  const glareBuf = demoOral(640, 480, { glare: true });
  const glare = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(glareBuf, { oral_view: "PALATE", quality_flags: ["GLARE"] }));
  check("image", "Glare is rejected server-side", glare.status === 422 && dark.status === 422 && glare.data.flags.includes("GLARE"), glare.data);
  const overexposedBuf = makePng(640, 480, function () { return [255, 255, 255]; });
  const overexposed = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(overexposedBuf, { oral_view: "TONGUE" }));
  check("image", "Overexposed image is rejected", overexposed.status === 422 && overexposed.data.flags.includes("OVEREXPOSED"), overexposed.data);
  const spoofedGood = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(goodBuf, { oral_view: "TONGUE", quality_status: "POOR", quality_flags: ["TOO_DARK"] }));
  check("image", "Client quality fields cannot downgrade or override server validation",
    spoofedGood.status === 201 && spoofedGood.data.quality_status === "ACCEPTABLE" && !spoofedGood.data.quality_flags.flags.includes("TOO_DARK"));
  const site = await call("POST", "/screenings/" + sid + "/images", hw, imageForm(goodBuf, { oral_view: "TONGUE", body_site: "KNEE" }));
  check("image", "Unknown body site rejected", site.status === 400 && site.data.code === "INVALID_BODY_SITE");
  const raw = await call("GET", "/images/" + good.data.id + "/file", null);
  check("image", "Image file not readable without authorisation", raw.status === 401);

  // ---------- AI ----------
  const demoNotice = oralApi.normalise({ demo: true }, "ACCEPTABLE");
  check("ai", "AI output always carries an advisory disclaimer",
    /does not confirm or rule out cancer/.test(oralApi.normalise({}, "ACCEPTABLE").disclaimer));
  check("ai", "Every AI result is marked NOT FOR CLINICAL USE",
    oralApi.normalise({}, "ACCEPTABLE").disclaimer.includes("NOT FOR CLINICAL USE"));
  const skippedImage = await oralApi.analyzeImage("not-read-for-poor-image.png", "image/png", "poor.png", "POOR");
  check("ai", "Skipped poor-image advisory is marked NOT FOR CLINICAL USE",
    skippedImage.skipped && skippedImage.structured.disclaimer.includes("NOT FOR CLINICAL USE"));
  check("ai", "Demo responses are explicitly marked not for clinical use",
    demoNotice.is_demonstration && demoNotice.disclaimer.includes("DEMO AI – NOT FOR CLINICAL USE"));
  const an = await call("POST", "/screenings/" + sid + "/analyze", hw);
  const rows = an.data.analyses || [];
  const okRow = rows.find(function (r) { return r.image_id === good.data.id; });
  const rejectedHashes = [sha(blurBuf), sha(darkBuf), sha(glareBuf), sha(overexposedBuf)];
  const rejectedStored = await db("SELECT COUNT(*)::int AS c FROM images WHERE screening_id=$1 AND sha256=ANY($2::varchar[])", [sid, rejectedHashes]);
  check("ai", "Rejected poor images were not stored or sent for AI analysis",
    [blur, dark, glare, overexposed].every(function (r) { return r.status === 422; }) && rejectedStored.rows[0].c === 0 &&
      rows.every(function (r) { return [good.data.id, spoofedGood.data.id].includes(r.image_id); }), rows);
  const storedRawRow = okRow && (await db("SELECT raw_response FROM ai_analyses WHERE id=$1", [okRow.id])).rows[0];
  const storedRaw = storedRawRow && storedRawRow.raw_response;
  check("ai", "AI API response excludes raw provider payload", okRow && !Object.prototype.hasOwnProperty.call(okRow, "raw_response"));
  const rawDemo = storedRaw && (storedRaw.demo === true || storedRaw.is_demo === true);
  const expectedDemo = process.env.ORAL_API_IS_DEMO === "true" || rawDemo;
  const rawModel = storedRaw && (storedRaw.result || storedRaw);
  const reportedProvenance = rawModel && (rawModel.model_provenance || rawModel.provenance || rawModel.training_data) || null;
  check("ai", "Good-quality upload submitted and provider result stored", okRow && okRow.status === "SUCCESS" && okRow.provider && okRow.model_version &&
    ["IMAGE_INSUFFICIENT", "SUSPICIOUS_FOR_REVIEW", "NO_SUSPICIOUS_FINDING", "INDETERMINATE"].includes(okRow.outcome) && okRow.structured_output &&
    okRow.structured_output.is_demonstration === expectedDemo && okRow.model_provenance === reportedProvenance, okRow);
  check("ai", "Localization contains only provider-reported data", okRow &&
    (okRow.localization === null || typeof okRow.localization === "object"));
  const rawVersion = storedRaw && (storedRaw.model_version || storedRaw.version || storedRaw.model);
  check("ai", "Raw API response remains stored in PostgreSQL (not exposed to clients)", storedRaw && typeof storedRaw === "object" &&
    (!rawVersion || rawVersion === okRow.model_version), storedRaw);
  const disclaimer = okRow && okRow.structured_output && okRow.structured_output.disclaimer;
  check("ai", "AI wording never confirms or rules out cancer", typeof disclaimer === "string" &&
    /does not confirm/.test(disclaimer) && !/cancer[- ]free|confirmed cancer/i.test(
      JSON.stringify(okRow.structured_output).replace(disclaimer, "")));
  check("ai", "AI request outcome and attempts are persisted", okRow && ["SUCCESS", "FAILED"].includes(okRow.status) &&
    Number.isInteger(okRow.attempts) && okRow.attempts > 0, okRow);
  const caseView = await call("GET", "/screenings/" + sid, mo);
  check("ai", "Analysis history is kept without exposing raw provider response", caseView.data.ai_analyses.filter(function (a) {
    return a.image_id === good.data.id && !Object.prototype.hasOwnProperty.call(a, "raw_response");
  }).length >= 1);
  check("ai", "AI results stay separate from MO decisions (no review created by AI)", caseView.data.reviews.length === 0);
  check("phase5", "AI advisory cannot be released before explicit Medical Officer approval",
    (await call("POST", "/screenings/" + sid + "/ai-analyses/" + okRow.id + "/release-to-patient", mo, { reason: "Release for patient review" })).status === 409);

  // ---------- Offline sync idempotency ----------
  const cu = crypto.randomUUID();
  const body = { full_name: "Offline Sync " + stamp, age: 40, gender: "MALE", mobile: "96" + String(stamp).padStart(8, "0"), village: "G. Madugula", phc: "PHC Kondapur", client_uuid: cu };
  const o1 = await call("POST", "/patients", hw, body), o2 = await call("POST", "/patients", hw, body);
  created.push(o1.data.id);
  check("offline", "Offline-created patient synced (201)", o1.status === 201);
  check("offline", "Duplicate sync retry returns the same patient (200, no duplicate)", o2.status === 200 && o2.data.id === o1.data.id && o2.data.sync_replayed === true);
  check("offline", "Exactly one row for the client id", (await db("SELECT COUNT(*)::int c FROM patients WHERE client_uuid=$1", [cu])).rows[0].c === 1);
  await call("POST", "/patients/" + o1.data.id + "/consents", hw, { purposes: ALL, language: "te" });
  const scu = crypto.randomUUID();
  const sc1 = await call("POST", "/screenings", hw, { patient_id: o1.data.id, client_uuid: scu }), sc2 = await call("POST", "/screenings", hw, { patient_id: o1.data.id, client_uuid: scu });
  check("offline", "Screening retry with same client id is idempotent", sc1.status === 201 && sc2.status === 200 && sc2.data.id === sc1.data.id);
  const icu = crypto.randomUUID();
  const i1 = await call("POST", "/screenings/" + sc1.data.id + "/images", hw, imageForm(goodBuf, { oral_view: "TONGUE", client_uuid: icu, sha256: sha(goodBuf) }));
  const i2 = await call("POST", "/screenings/" + sc1.data.id + "/images", hw, imageForm(goodBuf, { oral_view: "TONGUE", client_uuid: icu, sha256: sha(goodBuf) }));
  check("offline", "Image retry with same client id stores one image", i1.status === 201 && i2.status === 200 && i2.data.id === i1.data.id &&
    (await db("SELECT COUNT(*)::int c FROM images WHERE screening_id=$1", [sc1.data.id])).rows[0].c === 1);
  const an1 = await call("POST", "/screenings/" + sc1.data.id + "/analyze", hw, { only_new: true });
  const an2 = await call("POST", "/screenings/" + sc1.data.id + "/analyze", hw, { only_new: true });
  const firstSyncAnalysis = an1.data.analyses[0];
  const secondSyncCount = firstSyncAnalysis && firstSyncAnalysis.status === "SUCCESS" ? 0 : 1;
  const expectedAnalysisRows = 1 + secondSyncCount;
  check("offline", "only_new suppresses successful analyses and allows failed ones to retry",
    an1.data.analyses.length === 1 && an2.data.analyses.length === secondSyncCount &&
    (await db("SELECT COUNT(*)::int c FROM ai_analyses WHERE screening_id=$1", [sc1.data.id])).rows[0].c === expectedAnalysisRows);
  const sub1 = await call("POST", "/screenings/" + sc1.data.id + "/submit", hw), sub2 = await call("POST", "/screenings/" + sc1.data.id + "/submit", hw);
  check("offline", "Repeated submit is safe (second call is a no-op)", sub1.status === 200 && sub2.status === 200 && sub2.data.sync_replayed === true);

  // ---------- Specialist assigned-care ----------
  check("security", "Specialist cannot open a patient not referred to them (404)", (await call("GET", "/patients/" + p1.id, sp)).status === 404);
  await call("POST", "/screenings/" + sid + "/submit", hw);
  const missingReviewReason = await call("POST", "/screenings/" + sid + "/review", mo, { decision: "APPROVE", signed_name: "Dr. Ravi Kumar" });
  check("phase5", "Clinical review requires a decision reason", missingReviewReason.status === 400 && missingReviewReason.data.code === "REASON_REQUIRED");
  const review = await call("POST", "/screenings/" + sid + "/review", mo, {
    decision: "APPROVE", decision_reason: "Clinical review completed; patient result can be considered for release",
    clinical_impression: "SUSPICIOUS", signed_name: "Dr. Ravi Kumar"
  });
  check("phase5", "Medical Officer approval persists reason and screening decision",
    review.status === 201 && review.data.decision === "APPROVE" && !!review.data.decision_reason);
  const reviewAudit = await db("SELECT action,details FROM audit_events WHERE entity='screenings' AND entity_id=$1 AND action='CLINICAL_DECISION' ORDER BY created_at DESC LIMIT 1", [sid]);
  check("phase5", "Clinical decision creates an audit event", reviewAudit.rows[0] && reviewAudit.rows[0].details.decision === "APPROVE");
  const decisionScreen = await call("POST", "/screenings", hw, { patient_id: p1.id });
  const additionalImages = await call("POST", "/screenings/" + decisionScreen.data.id + "/review", mo, {
    decision: "REQUEST_ADDITIONAL_IMAGES", decision_reason: "Insufficient view coverage; additional views are needed",
    signed_name: "Dr. Ravi Kumar"
  });
  const additionalImagesStatus = (await db("SELECT status FROM screenings WHERE id=$1", [decisionScreen.data.id])).rows[0].status;
  const rejected = await call("POST", "/screenings/" + decisionScreen.data.id + "/review", mo, {
    decision: "REJECT", decision_reason: "The submitted case does not meet the screening criteria",
    signed_name: "Dr. Ravi Kumar"
  });
  check("phase5", "Medical Officer can request additional images with a reason",
    additionalImages.status === 201 && additionalImagesStatus === "RECAPTURE_REQUESTED");
  check("phase5", "Medical Officer can reject and review history is retained",
    rejected.status === 201 && rejected.data.decision === "REJECT" &&
      (await db("SELECT COUNT(*)::int AS c FROM clinical_reviews WHERE screening_id=$1", [decisionScreen.data.id])).rows[0].c === 2);
  check("phase5", "Non-clinician cannot release an AI advisory (403)",
    (await call("POST", "/screenings/" + sid + "/ai-analyses/" + okRow.id + "/release-to-patient", hw, { reason: "Not authorized" })).status === 403);
  check("phase5", "AI result release reason is required",
    (await call("POST", "/screenings/" + sid + "/ai-analyses/" + okRow.id + "/release-to-patient", mo, {})).status === 400);
  const ref = await call("POST", "/referrals", mo, { patient_id: p1.id, screening_id: sid, specialist_id: 3, hospital_name: "District Hospital Sangareddy", specialty: "Oral Medicine", reason: "Persistent white patch", priority: "HIGH" });
  check("security", "After referral the assigned specialist can open the patient", (await call("GET", "/patients/" + p1.id, sp)).status === 200);
  check("image replacement", "Only Specialists may create a replacement request",
    (await call("POST", "/referrals/" + ref.data.id + "/image-replacements", mo,
      { original_image_id: good.data.id, reason: "BLURRED", patient_instructions: "Please retake in good light." })).status === 403);
  const imageRequest = await call("POST", "/referrals/" + ref.data.id + "/image-replacements", sp,
    { original_image_id: good.data.id, reason: "BLURRED", patient_instructions: "Please retake in good light and keep the tongue in focus." });
  check("image replacement", "Assigned Specialist creates a patient-facing image request",
    imageRequest.status === 201 && imageRequest.data.status === "IMAGE_REQUESTED");
  const photoRetakeScreen = await call("POST", "/screenings", hw, { patient_id: p1.id });
  const photoRetakeImage = await call("POST", "/screenings/" + photoRetakeScreen.data.id + "/images", hw,
    imageForm(goodBuf, { oral_view: "TONGUE" }));
  const photoRetakeReview = await call("POST", "/screenings/" + photoRetakeScreen.data.id + "/review", mo, {
    decision: "RECAPTURE",
    decision_reason: "The original photograph needs a clearer replacement.",
    signed_name: "Dr. Ravi Kumar",
    image_request: {
      original_image_id: photoRetakeImage.data.id,
      reason: "BLURRED",
      patient_instructions: "Please retake in good light and keep the tongue in focus."
    }
  });
  check("image replacement", "Medical Officer photo-retake decision creates the existing patient replacement request",
    photoRetakeReview.status === 201 && photoRetakeReview.data.image_replacement_request &&
      photoRetakeReview.data.image_replacement_request.status === "IMAGE_REQUESTED");
  const views = await db("SELECT COUNT(*)::int c FROM audit_events WHERE action='VIEW' AND entity='patients' AND entity_id=$1 AND user_id=3", [p1.id]);
  check("security", "Record access is audited (who viewed which patient)", views.rows[0].c >= 1);

  // ---------- Referral completion ----------
  check("referral", "New referral starts as CREATED with a due date", ref.data.status === "CREATED" && !!ref.data.due_by);
  const early = await call("PUT", "/referrals/" + ref.data.id, sp, { status: "COMPLETED" });
  check("referral", "Cannot mark COMPLETED before specialist assessment", early.status === 400 && early.data.code === "ASSESSMENT_REQUIRED");
  const conf = await call("POST", "/referrals/" + ref.data.id + "/confirm-hospital", nav, { hospital_reference: "DH-" + stamp });
  check("referral", "Hospital confirmation moves referral to ACCEPTED", conf.data.status === "ACCEPTED" && !!conf.data.hospital_confirmed_at);
  check("referral", "Navigator cannot complete the assessment (403)", (await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", nav, { specialist_assessment: "x" })).status === 403);
  check("referral", "Assessment text required", (await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, {})).status === 400);
  check("phase5", "Specialist assessment requires a clinical reason",
    (await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, { specialist_assessment: "x" })).data.code === "REASON_REQUIRED");
  const done = await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, {
    specialist_assessment: "Homogeneous leukoplakia, simulated", recommendation: "Incisional biopsy", reason: "Assessment completed after image review"
  });
  check("referral", "Specialist assessment completes the referral", done.data.status === "COMPLETED" && !!done.data.assessment_completed_at);
  const audit = await db("SELECT details FROM audit_events WHERE entity='referrals' AND entity_id=$1 AND action='ASSESSMENT_COMPLETED'", [ref.data.id]);
  check("referral", "Audit records previous and new status", audit.rows[0] && audit.rows[0].details.from === "ACCEPTED" && audit.rows[0].details.to === "COMPLETED");
  check("phase5", "Assessment is approved but not automatically released",
    done.data.patient_release_status === "APPROVED" && !done.data.patient_released_at);
  check("phase5", "Assigned specialist can access the referral assessment",
    (await call("GET", "/referrals/" + ref.data.id, sp)).status === 200);
  check("phase5", "Referral release requires an explicit reason",
    (await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp, {})).status === 400);
  await db("UPDATE referrals SET due_by = CURRENT_DATE - 1 WHERE id=$1", [ref.data.id]);
  const ref2 = await call("POST", "/referrals", mo, { patient_id: p1.id, specialist_id: 3, hospital_name: "MNJ Cancer Hospital Hyderabad", specialty: "Surgical Oncology", reason: "Second opinion", priority: "URGENT" });
  await db("UPDATE referrals SET due_by = CURRENT_DATE - 2 WHERE id=$1", [ref2.data.id]);
  const overdue = await call("GET", "/referrals?overdue=1", mo);
  check("referral", "Overdue referrals listed (completed ones excluded)", overdue.data.some(function (r) { return r.id === ref2.data.id; }) && !overdue.data.some(function (r) { return r.id === ref.data.id; }));
  check("referral", "Escalation needs a note", (await call("POST", "/referrals/" + ref2.data.id + "/escalate", nav, {})).status === 400);
  check("referral", "Navigator escalates an overdue referral", !!(await call("POST", "/referrals/" + ref2.data.id + "/escalate", nav, { note: "No hospital date after 2 calls" })).data.escalated_at);

  // ---------- Appointments ----------
  let date, slots;
  for (let offset = 9; offset < 120; offset++) {
    date = new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
    slots = await call("GET", "/appointments/slots?hospital=" + encodeURIComponent("District Hospital Sangareddy") + "&date=" + date, nav);
    if (slots.status === 200 && slots.data.length >= 2) break;
  }
  if (!slots || slots.status !== 200 || slots.data.length < 2) throw new Error("No synthetic appointment date with two available slots");
  const ap = await call("POST", "/appointments", nav, { patient_id: p1.id, referral_id: ref2.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: date, appointment_time: slots.data[0] });
  check("appointment", "Past date rejected", (await call("POST", "/appointments", nav, { patient_id: p1.id, hospital_name: "PHC Kondapur", appointment_date: "2024-01-01", appointment_time: "09:00" })).status === 400);
  const rs = await call("PUT", "/appointments/" + ap.data.id, nav, { appointment_date: date, appointment_time: slots.data[1] });
  check("appointment", "Rescheduling works", rs.data.status === "RESCHEDULED" && rs.data.appointment_time === slots.data[1]);
  const noReason = await call("PUT", "/appointments/" + ap.data.id, nav, { status: "MISSED" });
  check("appointment", "Missed appointment requires a reason", noReason.status === 400 && noReason.data.code === "MISSED_REASON_REQUIRED");
  const missed = await call("PUT", "/appointments/" + ap.data.id, nav, { status: "MISSED", missed_reason: "NO_TRANSPORT", missed_note: "Bus strike" });
  check("appointment", "Missed appointment recorded with reason + attendance time", missed.data.status === "MISSED" && missed.data.missed_reason === "NO_TRANSPORT" && !!missed.data.attendance_marked_at);
  const task = (await db("SELECT * FROM navigation_tasks WHERE patient_id=$1 AND missed_reason='NO_TRANSPORT' ORDER BY id DESC LIMIT 1", [p1.id])).rows[0];
  check("appointment", "Missed appointment creates a navigator task with the reason", !!task);
  check("appointment", "Closed appointment cannot be changed again", (await call("PUT", "/appointments/" + ap.data.id, nav, { status: "COMPLETED" })).status === 400);
  const prev = await call("GET", "/reminders/preview?appointment_id=" + ap.data.id + "&language=te", nav);
  check("reminder", "Telugu reminder text generated without sensitive words", /ఆరోగ్య దృష్టి/.test(prev.data.message) && !/cancer|biopsy|క్యాన్సర్|బయాప్సీ/i.test(prev.data.message), prev.data);
  const rem = await call("POST", "/reminders", nav, { appointment_id: ap.data.id, channel: "SMS", language: "te" });
  check("reminder", "SMS reminder without provider recorded as FAILED with reason (not faked)", rem.status === 201 && rem.data.status === "FAILED" && /No SMS provider/.test(rem.data.provider_note));
  const rem2 = await call("POST", "/reminders", nav, { appointment_id: ap.data.id, channel: "PHONE_CALL", language: "en" });
  check("reminder", "Phone-call reminder recorded", rem2.data.status === "RECORDED");

  // ---------- Navigation ----------
  check("navigation", "Unassigned task can be claimed", (await call("POST", "/navigation/" + task.id + "/claim", nav)).data.navigator_id === 4);
  let last;
  for (let i = 0; i < 3; i++) last = await call("POST", "/navigation/" + task.id + "/attempts", nav, { channel: "PHONE", outcome: "NO_ANSWER", notes: "attempt " + (i + 1) });
  check("navigation", "Three unanswered attempts mark the task LOST_CONTACT", last.data.status === "LOST_CONTACT" && !!last.data.lost_contact_at, last.data);
  const att = await call("GET", "/navigation/" + task.id + "/attempts", nav);
  check("navigation", "Contact attempt history kept (3 entries)", att.data.length === 3);
  const q = await call("GET", "/navigation/queues", nav);
  check("navigation", "Queues: lost contact, missed appointments, overdue referrals", q.data.lost_contact.some(function (x) { return x.id === task.id; }) && q.data.overdue_referrals.some(function (x) { return x.id === ref2.data.id; }) && q.data.missed_appointments.some(function (x) { return x.id === ap.data.id; }));
  check("navigation", "Transport assistance flag can be set", (await call("PUT", "/navigation/" + task.id, nav, { transport_required: true, transport_arranged: true })).data.transport_arranged === true);
  check("navigation", "Escalation workflow", !!(await call("POST", "/navigation/" + task.id + "/escalate", nav, { note: "Lost contact" })).data.escalated_at);

  // ---------- Diagnosis & treatment ----------
  const invr = await call("POST", "/investigations", sp, { patient_id: p1.id, referral_id: ref.data.id, investigation_type: "Incisional biopsy" });
  check("diagnosis", "Navigator cannot enter a diagnosis (403)", (await call("POST", "/outcomes/diagnoses", nav, { patient_id: p1.id, category: "CLINICAL_SUSPICION" })).status === 403);
  check("diagnosis", "Health worker cannot enter a diagnosis (403)", (await call("POST", "/outcomes/diagnoses", hw, { patient_id: p1.id, category: "SCREEN_POSITIVE" })).status === 403);
  check("diagnosis", "MO records screen-positive", (await call("POST", "/outcomes/diagnoses", mo, { patient_id: p1.id, referral_id: ref.data.id, category: "SCREEN_POSITIVE", summary: "White patch on screening" })).status === 201);
  const early2 = await call("POST", "/outcomes/diagnoses", sp, { patient_id: p1.id, investigation_id: invr.data.id, category: "PATHOLOGY_CONFIRMED_MALIGNANCY" });
  check("diagnosis", "Pathology-confirmed category refused before a report exists", early2.status === 400 && early2.data.code === "PATHOLOGY_REPORT_REQUIRED");
  check("diagnosis", "Navigator may not write the clinician review", (await call("PUT", "/investigations/" + invr.data.id, nav, JSON.parse('{"doctor_review":"x"}'))).status === 403);
  const rf = new FormData(); rf.append("report_summary", "SIMULATED: mild epithelial dysplasia"); rf.append("report", new Blob([Buffer.from("%PDF-1.4\n% simulated pathology report\n")], { type: "application/pdf" }), "report.pdf");
  const up = await call("PUT", "/investigations/" + invr.data.id, sp, rf);
  check("diagnosis", "Simulated pathology report (PDF) uploaded -> REPORT_RECEIVED", up.data.status === "REPORT_RECEIVED");
  check("diagnosis", "Status cannot move backwards", (await call("PUT", "/investigations/" + invr.data.id, sp, { status: "SCHEDULED" })).status === 400);
  const rev = new FormData(); rev.append("status", "CLINICIAN_REVIEWED"); rev.append("doctor_review", "Reviewed: dysplasia, simulated");
  check("diagnosis", "Clinician review recorded", (await call("PUT", "/investigations/" + invr.data.id, sp, rev)).data.status === "CLINICIAN_REVIEWED");
  const pre = await call("POST", "/outcomes/diagnoses", sp, { patient_id: p1.id, investigation_id: invr.data.id, referral_id: ref.data.id, category: "CLINICIAN_ASSESSED_PRECANCER", summary: "Simulated OPMD" });
  check("diagnosis", "Clinician-assessed precancer recorded (simulated)", pre.status === 201 && pre.data.is_simulated === true);
  let dxBlocked = false;
  try { await db("UPDATE diagnoses SET category='NO_MALIGNANCY_ON_PATHOLOGY' WHERE id=$1", [pre.data.id]); } catch (e) { dxBlocked = /append-only/.test(e.message); }
  check("diagnosis", "Diagnoses are append-only", dxBlocked);
  const tr = await call("POST", "/outcomes/treatments", nav, { patient_id: p1.id, referral_id: ref.data.id, diagnosis_id: pre.data.id, status: "STARTED", facility: "District Hospital Sangareddy", started_on: date, next_followup_date: date });
  check("diagnosis", "Treatment initiation linked to diagnosis", tr.status === 201);
  check("diagnosis", "Follow-up after treatment creates a navigator reminder task",
    (await db("SELECT COUNT(*)::int c FROM navigation_tasks WHERE patient_id=$1 AND notes='Follow-up after treatment'", [p1.id])).rows[0].c === 1);

  // ---------- Video ----------
  let vdate = null;
  let vslots = { status: 0, data: [] };
  for (let offset = 10; offset <= 365; offset++) {
    vdate = new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
    vslots = await call("GET", "/appointments/slots?hospital=" + encodeURIComponent("District Hospital Sangareddy") + "&date=" + vdate, nav);
    if (vslots.status === 200 && Array.isArray(vslots.data) && vslots.data.length) break;
  }
  const vap = vslots.status === 200 && Array.isArray(vslots.data) && vslots.data.length
    ? await call("POST", "/appointments", nav, { patient_id: p1.id, referral_id: ref.data.id, specialist_id: 3, hospital_name: "District Hospital Sangareddy", appointment_date: vdate, appointment_time: vslots.data[0], mode: "VIDEO" })
    : { status: 503, data: { message: "No available synthetic video appointment slot found within 365 days" } };
  const videoAppointmentId = vap.status === 201 && vap.data && vap.data.id ? vap.data.id : null;
  check("video", "Synthetic video appointment fixture created", !!videoAppointmentId, { status: vap.status, message: vap.data && vap.data.message });
  let hostMeeting = null;
  let host = null;
  if (videoAppointmentId) {
    check("video", "Unconfirmed video appointment cannot be joined", (await call("GET", "/video/" + videoAppointmentId + "/access", sp)).data.code === "NOT_CONFIRMED");
    await call("PUT", "/appointments/" + videoAppointmentId, nav, { status: "CONFIRMED" });
    check("video", "Health worker cannot join a video consultation (403)", (await call("GET", "/video/" + videoAppointmentId + "/access", hw)).status === 403);
    check("video", "Navigator cannot join (403)", (await call("GET", "/video/" + videoAppointmentId + "/access", nav)).status === 403);
    check("video", "Admin cannot join (403)", (await call("GET", "/video/" + videoAppointmentId + "/access", admin)).status === 403);
    host = await call("GET", "/video/" + videoAppointmentId + "/access", sp);
    check("video", "Assigned specialist receives a scoped meeting token", host.status === 200 && host.data.side === "host" &&
      !!host.data.meeting_token && !!host.data.session_expires_at);
    hostMeeting = { auth: sp, meetingToken: host.data.meeting_token };
    check("video", "Signalling without a meeting token is rejected",
      (await call("POST", "/video/" + videoAppointmentId + "/signal", sp, { type: "join", payload: null })).status === 401);
    check("video", "Host joins the authorized session", (await call("POST", "/video/" + videoAppointmentId + "/signal", hostMeeting, { type: "join", payload: null })).status === 201);
  } else {
    ["Unconfirmed video appointment cannot be joined", "Health worker cannot join a video consultation (403)",
      "Navigator cannot join (403)", "Admin cannot join (403)", "Assigned specialist receives a scoped meeting token",
      "Signalling without a meeting token is rejected", "Host joins the authorized session"].forEach(function (name) {
      check("video", name, false, "Cannot run without the synthetic appointment fixture");
    });
  }
  const p2 = await newPatient(hw); created.push(p2.id);
  const otherPatient = await call("POST", "/patient-auth/send-otp", null, { mobile: p2.mobile });
  const op = await call("POST", "/patient-auth/verify-otp", null, { mobile: p2.mobile, otp: otherPatient.data.dev_otp });
  if (videoAppointmentId) {
    const otherPatientAccess = await call("GET", "/video/" + videoAppointmentId + "/access", op.data.token);
    check("video", "Another patient cannot join this consultation (403)",
      otherPatientAccess.status === 403, { status: otherPatientAccess.status, message: otherPatientAccess.data && otherPatientAccess.data.message });
  } else {
    check("video", "Another patient cannot join this consultation (403)", false, "Cannot run without the synthetic appointment fixture");
  }
  check("image replacement", "Patient cannot access another patient's replacement request",
    (await call("GET", "/patient-portal/image-replacements/" + imageRequest.data.id, op.data.token)).status === 404);
  check("image replacement", "Patient cannot access another patient's Medical Officer photo-retake request",
    (await call("GET", "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id, op.data.token)).status === 404);
  await call("POST", "/auth/logout", op.data.token);
  await db("DELETE FROM patient_otp_requests WHERE mobile=$1", [p2.mobile]);
  const so = await call("POST", "/patient-auth/send-otp", null, { mobile: p1.mobile });
  const pv = await call("POST", "/patient-auth/verify-otp", null, { mobile: p1.mobile, otp: so.data.dev_otp });
  const patientRecapture = await call("GET", "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id, pv.data.token);
  check("image replacement", "Patient request shows screening date, requesting doctor, reason, and request time",
    patientRecapture.status === 200 && !!patientRecapture.data.screening_date &&
      !!patientRecapture.data.requesting_doctor_name && patientRecapture.data.reason === "BLURRED" &&
      !!patientRecapture.data.request_date);
  const patientRecaptureList = await call("GET", "/patient-portal/image-replacements", pv.data.token);
  check("image replacement", "Patient screening-history API includes the retake request",
    patientRecaptureList.status === 200 && patientRecaptureList.data.some(function (request) {
      return request.id === photoRetakeReview.data.image_replacement_request.id &&
        request.screening_date && request.requesting_doctor_name;
    }));
  check("image replacement", "Photo retake request appears as a patient dashboard notification",
    (await call("GET", "/patient-portal/notifications", pv.data.token)).data.some(function (n) {
      return n.type === "IMAGE_REPLACEMENT_IMAGE_REQUESTED" &&
        n.params.request_id === photoRetakeReview.data.image_replacement_request.id &&
        !!n.params.requesting_doctor_name;
    }));
  const rejectedRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(demoOral(640, 480, { dark: true }), { oral_view: "TONGUE" }));
  check("image replacement", "Poor patient recapture is rejected before acceptance",
    rejectedRetake.status === 422 && rejectedRetake.data.code === "IMAGE_NOT_SUITABLE");
  const blurredRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(blurBuf, { oral_view: "TONGUE" }));
  check("image replacement", "Blurred patient recapture is rejected using server-side pixel analysis",
    blurredRetake.status === 422 && blurredRetake.data.flags.includes("BLURRED"));
  const glareRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(glareBuf, { oral_view: "TONGUE" }));
  check("image replacement", "Glare in patient recapture is rejected using server-side pixel analysis",
    glareRetake.status === 422 && glareRetake.data.flags.includes("GLARE"));
  const undersizedRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(demoOral(320, 240), { oral_view: "TONGUE" }));
  check("image replacement", "Undersized patient recapture is rejected server-side",
    undersizedRetake.status === 400 && undersizedRetake.data.code === "IMAGE_INVALID");
  const invalidRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(Buffer.from("not an image"), { oral_view: "TONGUE" }));
  check("image replacement", "Invalid file signature is rejected server-side",
    invalidRetake.status === 400 && invalidRetake.data.code === "IMAGE_INVALID");
  const rejectedRetakeImages = await db(
    "SELECT COUNT(*)::int AS c FROM images WHERE replacement_request_id=$1",
    [photoRetakeReview.data.image_replacement_request.id]);
  check("image replacement", "Invalid and poor-quality attempts create no accepted image rows",
    rejectedRetakeImages.rows[0].c === 0);
  const submittedRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(goodBuf, { oral_view: "TONGUE" }));
  check("image replacement", "Quality-checked patient recapture advances to replacement submitted",
    submittedRetake.status === 201 && submittedRetake.data.status === "REPLACEMENT_SUBMITTED");
  const duplicateRetake = await call("POST",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id + "/submit", pv.data.token,
    imageForm(goodBuf, { oral_view: "TONGUE" }));
  const duplicateRetakeImages = await db(
    "SELECT COUNT(*)::int AS c FROM images WHERE replacement_request_id=$1",
    [photoRetakeReview.data.image_replacement_request.id]);
  check("image replacement", "Duplicate submission is rejected without creating duplicate image rows",
    duplicateRetake.status === 409 && duplicateRetake.data.code === "REPLACEMENT_NOT_ALLOWED" &&
      duplicateRetakeImages.rows[0].c === 1);
  const medicalOfficerCase = await call("GET", "/screenings/" + photoRetakeScreen.data.id, mo);
  check("image replacement", "Assigned Medical Officer can see the submitted replacement for review",
    medicalOfficerCase.status === 200 && medicalOfficerCase.data.image_replacement_requests.some(function (request) {
      return request.id === photoRetakeReview.data.image_replacement_request.id && request.status === "REPLACEMENT_SUBMITTED";
    }));
  const medicalOfficerQueue = await call("GET", "/screenings?status=RECAPTURE_REQUESTED", mo);
  check("image replacement", "Medical Officer review queue flags a submitted replacement for team review",
    medicalOfficerQueue.status === 200 && medicalOfficerQueue.data.some(function (screening) {
      return screening.id === photoRetakeScreen.data.id && screening.pending_image_replacements === 1;
    }));
  const acceptedRetake = await call("POST",
    "/screenings/" + photoRetakeScreen.data.id + "/image-replacements/" +
      photoRetakeReview.data.image_replacement_request.id + "/accept", mo, {});
  const patientAcceptedRetake = await call("GET",
    "/patient-portal/image-replacements/" + photoRetakeReview.data.image_replacement_request.id, pv.data.token);
  check("image replacement", "Medical Officer acceptance is visible to the patient",
    acceptedRetake.status === 200 && acceptedRetake.data.status === "IMAGE_ACCEPTED" &&
      patientAcceptedRetake.data.status === "IMAGE_ACCEPTED");
  const preservedRetakePhotos = await db(
    "SELECT COUNT(*)::int AS c FROM images WHERE screening_id=$1 AND id IN ($2,$3)",
    [photoRetakeScreen.data.id, photoRetakeImage.data.id, submittedRetake.data.id]);
  check("image replacement", "Original photograph and replacement remain separately stored",
    preservedRetakePhotos.rows[0].c === 2);
  check("security", "Patient account cannot access staff MFA enrollment",
    (await call("POST", "/auth/mfa/setup", pv.data.token, { password: "anything" })).status === 403);
  check("security", "Patient account cannot disable or regenerate staff MFA",
    (await call("POST", "/auth/mfa/disable", pv.data.token, { password: "anything", code: "123456" })).status === 403 &&
    (await call("POST", "/auth/mfa/recovery-codes", pv.data.token, { password: "anything", code: "123456" })).status === 403);
  check("image replacement", "Patient receives the image request notification",
    (await call("GET", "/patient-portal/notifications", pv.data.token)).data.some(function (n) {
      return n.type === "IMAGE_REPLACEMENT_IMAGE_REQUESTED" && n.params.request_id === imageRequest.data.id &&
        n.params.instructions.includes("good light");
    }));
  const poorReplacement = await call("POST", "/patient-portal/image-replacements/" + imageRequest.data.id + "/submit", pv.data.token,
    imageForm(demoOral(640, 480, { dark: true }), { oral_view: "TONGUE" }));
  check("image replacement", "Poor replacement is rejected before it is stored",
    poorReplacement.status === 422 && poorReplacement.data.code === "IMAGE_NOT_SUITABLE");
  check("image replacement", "Staff session cannot submit a patient replacement",
    (await call("POST", "/patient-portal/image-replacements/" + imageRequest.data.id + "/submit", sp,
      imageForm(goodBuf, { oral_view: "TONGUE" }))).status === 403);
  const replacementOne = await call("POST", "/patient-portal/image-replacements/" + imageRequest.data.id + "/submit", pv.data.token,
    imageForm(goodBuf, { oral_view: "TONGUE" }));
  check("image replacement", "Patient submits validated replacement and request status advances",
    replacementOne.status === 201 && replacementOne.data.status === "REPLACEMENT_SUBMITTED");
  const anotherRequest = await call("POST", "/referrals/" + ref.data.id + "/image-replacements/" + imageRequest.data.id + "/request-another", sp,
    { reason: "INCORRECT_ANGLE", patient_instructions: "Please center the requested oral area and retake." });
  check("image replacement", "Specialist can request another replacement with new instructions",
    anotherRequest.status === 200 && anotherRequest.data.status === "ANOTHER_IMAGE_REQUIRED");
  const patientRequestUpdated = await call("GET", "/patient-portal/image-replacements/" + imageRequest.data.id, pv.data.token);
  check("image replacement", "Patient sees status, patient-facing instructions, and timestamped history",
    patientRequestUpdated.status === 200 && patientRequestUpdated.data.status === "ANOTHER_IMAGE_REQUIRED" &&
      patientRequestUpdated.data.history.length === 3 && patientRequestUpdated.data.history.every(function (e) { return !!e.created_at; }));
  const replacementTwo = await call("POST", "/patient-portal/image-replacements/" + imageRequest.data.id + "/submit", pv.data.token,
    imageForm(goodBuf, { oral_view: "TONGUE" }));
  const acceptedReplacement = await call("POST", "/referrals/" + ref.data.id + "/image-replacements/" + imageRequest.data.id + "/accept", sp, {});
  check("image replacement", "Specialist accepts a resubmitted replacement",
    replacementTwo.status === 201 && acceptedReplacement.status === 200 && acceptedReplacement.data.status === "IMAGE_ACCEPTED");
  const preservedImages = await db(
    "SELECT COUNT(*)::int AS c FROM images WHERE id=$1 OR replacement_request_id=$2", [good.data.id, imageRequest.data.id]);
  check("image replacement", "Original and replacement image history is preserved",
    preservedImages.rows[0].c === 3);
  const replacementAudit = await db(
    "SELECT COUNT(*)::int AS c FROM audit_events WHERE entity='image_replacement_requests' AND entity_id=$1 AND action IN ('IMAGE_REPLACEMENT_REQUESTED','IMAGE_REPLACEMENT_SUBMITTED','IMAGE_REPLACEMENT_REJECTED','IMAGE_REPLACEMENT_ACCEPTED')",
    [imageRequest.data.id]);
  check("image replacement", "Request, upload, rejection, and acceptance are audited", replacementAudit.rows[0].c >= 5);
  check("image replacement", "Patient is notified when the image is accepted",
    (await call("GET", "/patient-portal/notifications", pv.data.token)).data.some(function (n) {
      return n.type === "IMAGE_REPLACEMENT_IMAGE_ACCEPTED" && n.params.request_id === imageRequest.data.id;
    }));
  const patientScreeningBeforeRelease = await call("GET", "/patient-portal/screenings/" + sid, pv.data.token);
  const hiddenAi = patientScreeningBeforeRelease.data.ai_reports.find(function (a) { return a.id === okRow.id; });
  check("phase5", "Patient cannot see an unreleased AI advisory",
    patientScreeningBeforeRelease.status === 200 && hiddenAi && hiddenAi.released === false && hiddenAi.outcome === null &&
      !Object.prototype.hasOwnProperty.call(hiddenAi, "raw_response"));
  const aiReleased = await call("POST", "/screenings/" + sid + "/ai-analyses/" + okRow.id + "/release-to-patient", mo,
    { reason: "Medical Officer reviewed the advisory and authorized patient access" });
  const patientScreeningAfterRelease = await call("GET", "/patient-portal/screenings/" + sid, pv.data.token);
  const visibleAi = patientScreeningAfterRelease.data.ai_reports.find(function (a) { return a.id === okRow.id; });
  check("phase5", "Explicitly released AI advisory is visible without raw provider response",
    aiReleased.status === 200 && visibleAi && visibleAi.released && visibleAi.outcome === okRow.outcome &&
      !Object.prototype.hasOwnProperty.call(visibleAi, "raw_response"));
  const referralBeforeRelease = await call("GET", "/patient-portal/referrals", pv.data.token);
  const patientReferralBeforeRelease = referralBeforeRelease.data.referrals.find(function (r) { return r.id === ref.data.id; });
  check("phase5", "Patient cannot see an unreleased specialist assessment",
    patientReferralBeforeRelease && !patientReferralBeforeRelease.patient_released_at &&
      patientReferralBeforeRelease.specialist_assessment === null && patientReferralBeforeRelease.reason === null);
  const referralReleased = await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp,
    { reason: "Specialist assessment reviewed and authorized for patient access" });
  const referralAfterRelease = await call("GET", "/patient-portal/referrals", pv.data.token);
  let patientReferralAfterRelease = referralAfterRelease.data.referrals.find(function (r) { return r.id === ref.data.id; });
  check("phase5", "Explicitly released referral assessment becomes visible to its patient",
    referralReleased.status === 200 && patientReferralAfterRelease && patientReferralAfterRelease.patient_released_at &&
      patientReferralAfterRelease.specialist_assessment === "Homogeneous leukoplakia, simulated");
  const changedAssessment = await call("POST", "/referrals/" + ref.data.id + "/complete-assessment", sp, {
    specialist_assessment: "Updated specialist assessment, simulated", recommendation: "Follow-up examination", reason: "Corrected and updated the assessment"
  });
  const hiddenAfterEdit = await call("GET", "/patient-portal/referrals", pv.data.token);
  patientReferralAfterRelease = hiddenAfterEdit.data.referrals.find(function (r) { return r.id === ref.data.id; });
  check("phase5", "Editing released assessment revokes access and records Updated Result",
    changedAssessment.status === 200 && changedAssessment.data.patient_release_status === "RELEASE_REVOKED" &&
      !patientReferralAfterRelease.patient_released_at && patientReferralAfterRelease.specialist_assessment === null);
  const revokeAudit = await db("SELECT action,details FROM audit_events WHERE entity='referrals' AND entity_id=$1 AND action='RESULT_RELEASE_REVOKED' ORDER BY created_at DESC LIMIT 1", [ref.data.id]);
  check("phase5", "Result revocation creates an audit event", revokeAudit.rows[0] && revokeAudit.rows[0].details.release_revoked === true);
  const approvedAgain = await call("POST", "/referrals/" + ref.data.id + "/approve-result", sp, { reason: "Updated assessment reviewed" });
  const rereleased = await call("POST", "/referrals/" + ref.data.id + "/release-to-patient", sp,
    { reason: "Updated assessment authorized for patient access" });
  const visibleUpdated = await call("GET", "/patient-portal/referrals", pv.data.token);
  const updatedPatientReferral = visibleUpdated.data.referrals.find(function (r) { return r.id === ref.data.id; });
  check("phase5", "Updated result requires approval and explicit re-release",
    approvedAgain.status === 200 && rereleased.status === 200 && updatedPatientReferral.patient_release_status === "RELEASED_TO_PATIENT" &&
      updatedPatientReferral.specialist_assessment === "Updated specialist assessment, simulated");
  const releaseAudits = await db("SELECT COUNT(*)::int AS c FROM audit_events WHERE entity='referrals' AND entity_id=$1 AND action='RESULT_RELEASED'", [ref.data.id]);
  check("phase5", "Release and re-release are both audited", releaseAudits.rows[0].c === 2);
  if (videoAppointmentId) {
    const guest = await call("GET", "/video/" + videoAppointmentId + "/access", pv.data.token);
    check("video", "Patient receives a separately scoped meeting token", guest.status === 200 && guest.data.side === "guest" && !!guest.data.meeting_token);
    const guestMeeting = { auth: pv.data.token, meetingToken: guest.data.meeting_token };
    check("video", "Patient joins the authorized session", (await call("POST", "/video/" + videoAppointmentId + "/signal", guestMeeting, { type: "join", payload: null })).status === 201);
    const offer = { type: "offer", sdp: "v=0 test-offer" };
    await call("POST", "/video/" + videoAppointmentId + "/signal", hostMeeting, { type: "offer", payload: offer });
    check("video", "Malformed signaling events are rejected",
      (await call("POST", "/video/" + videoAppointmentId + "/signal", hostMeeting, { type: "answer", payload: offer })).status === 400);
    const got = await call("GET", "/video/" + videoAppointmentId + "/signal?after=0", guestMeeting);
    check("video", "Signalling relayed only between the two participants",
      Array.isArray(got.data) && got.data.some(function (m) { return m.type === "offer" && m.from === "host"; }));
    check("video", "Participant leave is recorded and stops further signalling",
      (await call("POST", "/video/" + videoAppointmentId + "/signal", guestMeeting, { type: "leave", payload: null })).status === 201 &&
      (await call("POST", "/video/" + videoAppointmentId + "/signal", guestMeeting, { type: "candidate", payload: { candidate: "candidate:test" } })).status === 409);
    const videoAudit = await db("SELECT COUNT(*)::int AS c FROM audit_events WHERE entity='video_sessions' AND entity_id=$1 AND action IN ('VIDEO_SESSION_CREATED','VIDEO_JOIN')", [host.data.room]);
    check("video", "Video session creation and participant joins are audited", videoAudit.rows[0].c >= 3);
    check("video", "Authorized participant can terminate the session",
      (await call("POST", "/video/" + videoAppointmentId + "/session/end", hostMeeting, {})).status === 200);
    check("video", "Terminated session rejects later signaling",
      (await call("POST", "/video/" + videoAppointmentId + "/signal", guestMeeting, { type: "leave", payload: null })).status === 410);
    const expiredSession = await call("GET", "/video/" + videoAppointmentId + "/access", sp);
    await db("UPDATE video_sessions SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [expiredSession.data.room]);
    check("video", "Expired session is rejected even with a valid signed meeting token",
      (await call("GET", "/video/" + videoAppointmentId + "/signal?after=0", { auth: sp, meetingToken: expiredSession.data.meeting_token })).status === 410);
    await call("POST", "/patients/" + p1.id + "/consents", sp, { purposes: ["TELEMEDICINE"], consent_given: false, language: "en" });
    check("video", "Withdrawn telemedicine consent blocks the call", (await call("GET", "/video/" + videoAppointmentId + "/access", sp)).data.code === "CONSENT_MISSING");
  } else {
    ["Patient receives a separately scoped meeting token", "Patient joins the authorized session",
      "Malformed signaling events are rejected", "Signalling relayed only between the two participants",
      "Participant leave is recorded and stops further signalling", "Video session creation and participant joins are audited",
      "Authorized participant can terminate the session", "Terminated session rejects later signaling",
      "Expired session is rejected even with a valid signed meeting token", "Withdrawn telemedicine consent blocks the call"].forEach(function (name) {
      check("video", name, false, "Cannot run without the synthetic appointment fixture");
    });
  }
  await call("POST", "/auth/logout", pv.data.token);

  // ---------- Security ----------
  const rlEmail = "ratelimit." + stamp + "@aarogya.demo";
  let lastLogin;
  for (let i = 0; i < 6; i++) lastLogin = await call("POST", "/auth/login", null, { email: rlEmail, password: "Wrong@" + i });
  check("security", "Staff login locked after 5 failed attempts (429)", lastLogin.status === 429 && lastLogin.data.code === "LOGIN_LOCKED");
  const tmpEmail = "mfa.test." + stamp + "@aarogya.demo";
  const tmp = await call("POST", "/users", admin, { full_name: "MFA Test Admin", email: tmpEmail, password: "Temp@12345", role: "DISTRICT_ADMIN" });
  const tlog = (await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" })).data.token;
  check("security", "MFA setup requires current-password reauthentication",
    (await call("POST", "/auth/mfa/setup", tlog, { password: "Wrong@12345" })).status === 401);
  const setup = await call("POST", "/auth/mfa/setup", tlog, { password: "Temp@12345" });
  const invalidMfaCode = totp.generate(setup.data.secret, Date.now() + 600000);
  check("security", "MFA setup provides an authenticator seed and QR code",
    /^[A-Z2-7]{32}$/.test(setup.data.secret) && /^data:image\/png;base64,/.test(setup.data.qr_data_url));
  check("security", "MFA enable requires current-password reauthentication",
    (await call("POST", "/auth/mfa/enable", tlog, { code: "000000", password: "Wrong@12345" })).status === 401);
  check("security", "MFA enable rejects a wrong code",
    (await call("POST", "/auth/mfa/enable", tlog, { code: invalidMfaCode, password: "Temp@12345" })).status === 400);
  const enabled = await call("POST", "/auth/mfa/enable", tlog, { code: totp.generate(setup.data.secret), password: "Temp@12345" });
  check("security", "MFA enabled with a valid TOTP and returns recovery codes once",
    enabled.data.mfa_enabled === true && enabled.data.recovery_codes.length === 10);
  const storedRecovery = await db("SELECT code_hash FROM user_mfa_recovery_codes WHERE user_id=$1 AND used_at IS NULL", [tmp.data.id]);
  check("security", "Recovery codes are stored as hashes only",
    storedRecovery.rows.length === 10 && storedRecovery.rows.every(function (r) { return /^[0-9a-f]{64}$/.test(r.code_hash); }));
  const enc = (await db("SELECT mfa_secret_enc FROM users WHERE email=$1", [tmpEmail])).rows[0].mfa_secret_enc;
  check("security", "MFA secret stored encrypted (not plain base32)", enc.startsWith("v1:") && !enc.includes(setup.data.secret));
  const step1 = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  check("security", "Password alone no longer gives a session when MFA is on", step1.data.mfa_required === true && !step1.data.token);
  check("security", "MFA challenge token is not an API session", (await call("GET", "/auth/me", step1.data.mfa_token)).status === 401);
  check("security", "Wrong MFA code rejected", (await call("POST", "/auth/mfa/verify", null, { mfa_token: step1.data.mfa_token, code: invalidMfaCode })).status === 401);
  const step2 = await call("POST", "/auth/mfa/verify", null, { mfa_token: step1.data.mfa_token, code: totp.generate(setup.data.secret) });
  check("security", "Correct MFA code completes login", step2.status === 200 && !!step2.data.token);
  check("security", "MFA challenge token cannot be reused",
    (await call("POST", "/auth/mfa/verify", null, { mfa_token: step1.data.mfa_token, code: totp.generate(setup.data.secret) })).status === 401);
  const recoveryLogin = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  const recoveryUsed = await call("POST", "/auth/mfa/verify", null,
    { mfa_token: recoveryLogin.data.mfa_token, recovery_code: enabled.data.recovery_codes[0] });
  check("security", "A recovery code can complete MFA login once",
    recoveryUsed.status === 200 && !!recoveryUsed.data.token);
  const reuseLogin = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  check("security", "Recovery code reuse is rejected",
    (await call("POST", "/auth/mfa/verify", null,
      { mfa_token: reuseLogin.data.mfa_token, recovery_code: enabled.data.recovery_codes[0] })).status === 401);
  const mfaLimitLogin = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  let mfaLimited;
  for (let attempt = 0; attempt < 5; attempt++) {
    mfaLimited = await call("POST", "/auth/mfa/verify", null,
      { mfa_token: mfaLimitLogin.data.mfa_token, code: totp.generate(setup.data.secret, Date.now() + 600000) });
    if (mfaLimited.status === 429) break;
  }
  check("security", "MFA verification attempts are rate limited",
    mfaLimited.status === 429 && mfaLimited.data.code === "LOGIN_LOCKED");
  check("security", "MFA disable also requires password reauthentication",
    (await call("POST", "/auth/mfa/disable", step2.data.token,
      { code: totp.generate(setup.data.secret), password: "Wrong@12345" })).status === 401);
  check("security", "MFA can be disabled by its owner after password and TOTP reauthentication",
    (await call("POST", "/auth/mfa/disable", step2.data.token,
      { code: totp.generate(setup.data.secret), password: "Temp@12345" })).data.mfa_enabled === false);
  check("security", "Recovery-code login is audited",
    (await db("SELECT COUNT(*)::int AS c FROM audit_events WHERE user_id=$1 AND action='LOGIN_MFA_RECOVERY'", [tmp.data.id])).rows[0].c === 1);
  await db("UPDATE users SET is_active=FALSE WHERE id=$1", [tmp.data.id]);

  const signed = await call("GET", "/files/sign?resource=image:" + good.data.id, hw);
  const fileOk = await fetch(BASE + signed.data.url);
  check("security", "Signed image URL works without the login token and expires (" + signed.data.expires_in + "s)", fileOk.status === 200 && signed.data.expires_in <= 300 && !/eyJ/.test(signed.data.url));
  check("security", "Signed image response allows cross-origin embedding", fileOk.headers.get("cross-origin-resource-policy") === "cross-origin");
  check("security", "Tampered signature rejected (403)", (await fetch(BASE + signed.data.url.replace(/sig=(.)/, function (m, c) { return "sig=" + (c === "a" ? "b" : "a"); }))).status === 403);
  check("security", "Signature cannot be reused for another file (403)", (await fetch(BASE + signed.data.url.replace("image%3A" + good.data.id, "image%3A" + blur.data.id))).status === 403);
  check("security", "Admin cannot obtain a patient image link", (await call("GET", "/files/sign?resource=image:" + good.data.id, admin)).status === 404);
  check("security", "Specialist cannot get an image link for a patient not referred to them", (await call("GET", "/files/sign?resource=image:" + i1.data.id, sp)).status === 404);
  let auditBlocked = false;
  try { await db("DELETE FROM audit_events WHERE id = (SELECT MAX(id) FROM audit_events)"); } catch (e) { auditBlocked = /append-only/.test(e.message); }
  check("security", "Audit history is append-only (DELETE blocked)", auditBlocked);
  const usersJson = JSON.stringify((await call("GET", "/users", admin)).data);
  check("secrets", "User API never returns password hashes or MFA secrets", !/password_hash|\$2b\$|mfa_secret/.test(usersJson));
  const sec = await call("GET", "/patient-auth/config");
  check("secrets", "Public config exposes no secrets", !JSON.stringify(sec.data).includes(process.env.JWT_SECRET));
  const headers = (await fetch(BASE + "/health")).headers;
  check("security", "Security headers set (nosniff, frame deny, no-referrer)", headers.get("x-content-type-options") === "nosniff" && headers.get("x-frame-options") === "DENY" && headers.get("referrer-policy") === "no-referrer");

  // ---------- District analytics ----------
  const dist = await call("GET", "/dashboard/district", admin);
  const distJson = JSON.stringify(dist.data);
  check("district", "District KPIs include rates, suspicious, pathology, treatment, loss to follow-up, time-to-review/diagnosis",
    dist.status === 200 && ["screening_rate", "review_rate", "treatment_linkage_rate"].every(function (k) { return k in dist.data.rates; }) &&
    ["ai_suspicious", "biopsies_pending", "pathology_completed", "treatment_linked", "lost_to_follow_up", "avg_hours_to_review", "avg_days_to_diagnosis"].every(function (k) { return k in dist.data.counts; }), dist.data.counts);
  check("district", "No patient names, codes or mobiles in district data", !distJson.includes(p1.full_name) && !distJson.includes(p1.mobile) && !/AD-\d{4}-\d{5}/.test(distJson));
  check("district", "Small counts suppressed in breakdowns", /"<5"/.test(distJson));
  const filtered = await call("GET", "/dashboard/district?phc=" + encodeURIComponent("PHC Gopalpur"), admin);
  check("district", "PHC filter applied", filtered.data.filters.phc === "PHC Gopalpur" && filtered.data.counts.registered_patients < dist.data.counts.registered_patients);
  check("district", "Mandal filter accepted", (await call("GET", "/dashboard/district?mandal=Sangareddy", admin)).status === 200);
  const xlsx = await call("GET", "/dashboard/district/export?format=xlsx", admin);
  check("district", "Excel export is a real .xlsx (zip signature)", xlsx.status === 200 && xlsx.data[0] === 0x50 && xlsx.data[1] === 0x4b);
  const pdf = await call("GET", "/dashboard/district/export?format=pdf", admin);
  check("district", "PDF export is a real PDF", pdf.status === 200 && pdf.data.slice(0, 5).toString() === "%PDF-");
  check("district", "Health worker cannot export (403)", (await call("GET", "/dashboard/district/export?format=pdf", hw)).status === 403);
  check("district", "Exports are audited", (await db("SELECT COUNT(*)::int c FROM audit_events WHERE action='EXPORT' AND created_at >= $1", [startedAt])).rows[0].c >= 2);

  // ---------- Database failure ----------
  const child = spawn(process.execPath, ["-e", "require('./app').listen(5099)"], { cwd: path.join(__dirname, ".."),
    env: Object.assign({}, process.env, { DATABASE_URL: "postgresql://postgres:x@127.0.0.1:59999/none", LOG_LEVEL: "silent", DB_CONNECT_TIMEOUT_MS: "1500" }), stdio: "ignore" });
  for (let waited = 0; waited < 20000; waited += 500) {
    await new Promise(function (r) { setTimeout(r, 500); });
    try { await fetch("http://localhost:5099/api/health"); break; } catch (e) { /* child API still starting */ }
  }
  try {
    const h = await fetch("http://localhost:5099/api/health");
    const l = await fetch("http://localhost:5099/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "worker@aarogya.demo", password: "Demo@123" }) });
    const lj = await l.json();
    check("resilience", "Database down: health check returns 503", h.status === 503);
    check("resilience", "Database down: API returns a clean 503 message (no stack or SQL)", l.status === 503 && /Database is unavailable/.test(lj.message) && !/at |SELECT/.test(JSON.stringify(lj)));
  } finally { child.kill(); }

  // ---------- Secret leakage in source bundle and logs ----------
  const dist2 = path.join(__dirname, "../../frontend/dist");
  if (fs.existsSync(dist2)) {
    const bundle = fs.readdirSync(path.join(dist2, "assets")).filter(function (f) { return f.endsWith(".js"); }).map(function (f) { return fs.readFileSync(path.join(dist2, "assets", f), "utf8"); }).join("");
    let dbPassword = null;
    try { dbPassword = decodeURIComponent(new URL(process.env.DATABASE_URL).password); } catch (e) { dbPassword = null; }
    const secrets = [process.env.JWT_SECRET, process.env.DATA_ENCRYPTION_KEY, process.env.OTP_HASH_SECRET, dbPassword, process.env.FILE_URL_SECRET].filter(function (s) { return s && s.length > 6; });
    check("secrets", "Frontend bundle contains no backend secrets or DB password", secrets.every(function (s) { return !bundle.includes(s); }));
  } else check("secrets", "Frontend bundle scan (run `npm run build` in frontend first)", false, "frontend/dist missing");
  const logFile = process.env.TEST_SERVER_LOG;
  if (logFile && fs.existsSync(logFile)) {
    const log = fs.readFileSync(logFile, "utf8");
    check("secrets", "Server logs contain no JWTs, passwords, OTP hashes or patient names",
      !/eyJ[A-Za-z0-9_-]{10,}\./.test(log) && !log.includes("Demo@123") && !log.includes(p1.full_name) && !log.includes(p1.mobile) && !log.includes(process.env.JWT_SECRET));
  }

  // ---------- Summary ----------
  await db("UPDATE patients SET is_active=FALSE WHERE id = ANY($1)", [created.filter(Boolean)]);
  await db("DELETE FROM login_attempts WHERE created_at >= $1", [startedAt]);
  const passed = results.filter(function (r) { return r.ok; }).length;
  console.log("\n" + passed + " passed, " + (results.length - passed) + " failed");
  await pool.end();
  process.exit(passed === results.length ? 0 : 1);
}
run().catch(async function (err) { console.error("Test run crashed:", err); await pool.end(); process.exit(1); });
