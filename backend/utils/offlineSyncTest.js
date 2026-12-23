// Focused API/PostgreSQL checks for offline synchronization. Requires a migrated database and a running API.
// Creates synthetic records and deactivates the test patient; it never deletes or truncates data.
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const crypto = require("crypto");
const { pool } = require("../config/db");
const { demoOral } = require("./syntheticImage");

const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
let passed = 0, failed = 0, patientId = null, workerToken = null;
function check(name, ok) {
  if (ok) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name); }
}
async function call(method, url, token, body) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  const multipart = typeof FormData !== "undefined" && body instanceof FormData;
  if (body && !multipart) headers["Content-Type"] = "application/json";
  const response = await fetch(BASE + url, {
    method: method, headers: headers,
    body: body ? (multipart ? body : JSON.stringify(body)) : undefined,
  });
  let data = null;
  try { data = await response.json(); } catch (e) {}
  return { status: response.status, data: data };
}
async function login(email) {
  const response = await call("POST", "/auth/login", null, { email: email, password: "Demo@123" });
  if (response.status !== 200 || !response.data || !response.data.token) throw new Error("Demo account login failed");
  return response.data.token;
}

async function run() {
  try {
    workerToken = await login("worker@aarogya.demo");
    const medicalOfficerToken = await login("officer@aarogya.demo");
    const consentColumn = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='consents' AND column_name='client_uuid'");
    check("Consent idempotency migration is applied", consentColumn.rowCount === 1);
    if (!consentColumn.rowCount) return;

    const patientUuid = crypto.randomUUID();
    const patient = {
      client_uuid: patientUuid, full_name: "Offline Sync Test " + crypto.randomBytes(4).toString("hex"),
      age: 48, gender: "FEMALE", mobile: "9" + String(crypto.randomInt(100000000, 999999999)),
      village: "Offline Test Village",
    };
    const created = await Promise.all([
      call("POST", "/patients", workerToken, patient),
      call("POST", "/patients", workerToken, patient),
    ]);
    const patientOk = created.every(function (r) { return r.status === 200 || r.status === 201; }) &&
      created[0].data.id === created[1].data.id &&
      created.some(function (r) { return r.status === 201; }) && created.some(function (r) { return r.status === 200; });
    patientId = created[0].data && created[0].data.id;
    check("Concurrent patient sync requests replay one persisted patient", patientOk);
    const patientRows = patientId ? await pool.query("SELECT id FROM patients WHERE client_uuid=$1", [patientUuid]) : { rowCount: 0 };
    check("PostgreSQL contains exactly one patient for the client UUID", patientRows.rowCount === 1 && patientRows.rows[0].id === patientId);
    const wrongOwnerPatient = await call("POST", "/patients", medicalOfficerToken, patient);
    check("Different staff account cannot replay the patient UUID", wrongOwnerPatient.status === 409 && wrongOwnerPatient.data.code === "SYNC_ID_CONFLICT");
    if (!patientId) return;

    const purposes = ["CLINICAL_EXAMINATION", "DATA_PROCESSING", "ORAL_PHOTOGRAPHY", "TELEMEDICINE"];
    const consentIds = {};
    purposes.forEach(function (purpose) { consentIds[purpose] = crypto.randomUUID(); });
    const consentPayload = {
      purposes: purposes, client_uuids: consentIds, consent_given: true, language: "en",
      version: "AD-CONSENT-2026.1", witness_name: null,
    };
    const consents = await Promise.all([
      call("POST", "/patients/" + patientId + "/consents", workerToken, consentPayload),
      call("POST", "/patients/" + patientId + "/consents", workerToken, consentPayload),
    ]);
    check("Concurrent consent retries are accepted as one append-only set",
      consents.every(function (r) { return r.status === 200 || r.status === 201; }) &&
      consents[0].data.consents.length === purposes.length && consents[1].data.consents.length === purposes.length);
    const consentRows = await pool.query("SELECT client_uuid FROM consents WHERE client_uuid = ANY($1::uuid[])", [Object.values(consentIds)]);
    check("PostgreSQL contains one row per consent synchronization UUID", consentRows.rowCount === purposes.length);
    const wrongOwnerConsent = await call("POST", "/patients/" + patientId + "/consents", medicalOfficerToken, consentPayload);
    check("Different staff account cannot replay consent UUIDs", wrongOwnerConsent.status === 409 && wrongOwnerConsent.data.code === "SYNC_ID_CONFLICT");

    const screeningUuid = crypto.randomUUID();
    const screeningBody = { patient_id: patientId, client_uuid: screeningUuid };
    const screenings = await Promise.all([
      call("POST", "/screenings", workerToken, screeningBody),
      call("POST", "/screenings", workerToken, screeningBody),
    ]);
    const screeningId = screenings[0].data && screenings[0].data.id;
    check("Concurrent screening retries return the same screening",
      screenings.every(function (r) { return r.status === 200 || r.status === 201; }) &&
      screeningId === screenings[1].data.id &&
      screenings.some(function (r) { return r.status === 201; }) && screenings.some(function (r) { return r.status === 200; }));
    const screeningRows = await pool.query("SELECT id FROM screenings WHERE client_uuid=$1", [screeningUuid]);
    check("PostgreSQL contains exactly one screening for the client UUID", screeningRows.rowCount === 1);
    const wrongOwnerScreening = await call("POST", "/screenings", medicalOfficerToken, screeningBody);
    check("Different staff account cannot replay the screening UUID", wrongOwnerScreening.status === 409 && wrongOwnerScreening.data.code === "SYNC_ID_CONFLICT");

    const habitPayload = { habits: [{ habit: "GUTKHA", duration_years: 3, frequency: "Daily", notes: "synthetic" }], notes: "synthetic" };
    const symptomPayload = { symptoms: [{ symptom: "WHITE_PATCHES", duration_weeks: 2, notes: "synthetic" }] };
    const habitWrites = await Promise.all([
      call("PUT", "/screenings/" + screeningId + "/habits", workerToken, habitPayload),
      call("PUT", "/screenings/" + screeningId + "/habits", workerToken, habitPayload),
    ]);
    const symptomWrites = await Promise.all([
      call("PUT", "/screenings/" + screeningId + "/symptoms", workerToken, symptomPayload),
      call("PUT", "/screenings/" + screeningId + "/symptoms", workerToken, symptomPayload),
    ]);
    const habitRows = await pool.query("SELECT id FROM screening_habits WHERE screening_id=$1", [screeningId]);
    const symptomRows = await pool.query("SELECT id FROM screening_symptoms WHERE screening_id=$1", [screeningId]);
    check("Repeated habit replacement remains complete and atomic", habitWrites.every(function (r) { return r.status === 200; }) && habitRows.rowCount === 1);
    check("Repeated symptom replacement remains complete and atomic", symptomWrites.every(function (r) { return r.status === 200; }) && symptomRows.rowCount === 1);

    const imageUuid = crypto.randomUUID();
    function imageForm() {
      const form = new FormData();
      form.append("image", new Blob([demoOral(640, 480)], { type: "image/png" }), "offline-sync-test.png");
      form.append("oral_view", "TONGUE");
      form.append("quality_status", "ACCEPTABLE");
      form.append("client_uuid", imageUuid);
      return form;
    }
    const images = await Promise.all([
      call("POST", "/screenings/" + screeningId + "/images", workerToken, imageForm()),
      call("POST", "/screenings/" + screeningId + "/images", workerToken, imageForm()),
    ]);
    const imageRows = await pool.query("SELECT id FROM images WHERE client_uuid=$1", [imageUuid]);
    check("Concurrent image retries persist one image and return its acknowledgement",
      images.every(function (r) { return r.status === 200 || r.status === 201; }) &&
      images[0].data.id === images[1].data.id && imageRows.rowCount === 1);
    const wrongOwnerImage = await call("POST", "/screenings/" + screeningId + "/images", medicalOfficerToken, imageForm());
    check("Different staff account cannot replay the image UUID", wrongOwnerImage.status === 409 && wrongOwnerImage.data.code === "SYNC_ID_CONFLICT");
  } catch (err) {
    failed++;
    console.error("FAIL  Offline synchronization test setup/execution (" + (err.code || err.name || "error") + ")");
  } finally {
    if (patientId && workerToken) {
      const deactivated = await call("DELETE", "/patients/" + patientId, workerToken).catch(function () { return null; });
      if (deactivated && (deactivated.status === 200 || deactivated.status === 404)) {
        console.log("INFO  Synthetic test patient retained; deactivation requested");
      } else {
        console.error("WARN  Synthetic patient cleanup could not be confirmed; no records were deleted");
      }
    }
    await pool.end();
    console.log("\n" + passed + " passed, " + failed + " failed");
    if (failed) process.exitCode = 1;
  }
}
run();
