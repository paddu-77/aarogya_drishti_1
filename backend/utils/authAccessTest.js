// Authentication + authorization test against the running API and the real PostgreSQL database.
// Start the server first (npm start), with PATIENT_OTP_DEV_MODE=true, then: npm run test:auth
// Uses only synthetic data. Temporary test users/patients/OTP rows it creates are removed at the end.
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");
const { scopeSql } = require("../utils/access");

const BASE = process.env.TEST_BASE || "http://localhost:" + (process.env.PORT || 5001) + "/api";
const PASSWORD = "Demo@123";
const STAFF = [
  { email: "worker@aarogya.demo", role: "HEALTH_WORKER", home: "Health Worker dashboard" },
  { email: "officer@aarogya.demo", role: "MEDICAL_OFFICER", home: "Medical Officer dashboard" },
  { email: "specialist@aarogya.demo", role: "SPECIALIST", home: "Specialist dashboard" },
  { email: "navigator@aarogya.demo", role: "NAVIGATOR", home: "Patient Navigator dashboard" },
  { email: "admin@aarogya.demo", role: "DISTRICT_ADMIN", home: "District Admin dashboard" },
];
const TEST_MOBILES = ["9876500000", "9876500001", "9876500002", "9876500003", "9000000001", "9000000003"];
let passed = 0, failed = 0;

function safeExtra(value) {
  if (Array.isArray(value)) return value.map(safeExtra);
  if (value && typeof value === "object") {
    const out = {};
    Object.keys(value).forEach(function (key) { out[key] = /token|secret|otp|recovery|credential/i.test(key) ? "[redacted]" : safeExtra(value[key]); });
    return out;
  }
  return value;
}

function check(name, ok, extra) {
  if (ok) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name + (extra !== undefined ? "  -> " + JSON.stringify(safeExtra(extra)) : "")); }
}
async function call(method, url, token, body) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + url, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch (e) { /* file or empty body */ }
  return { status: res.status, data: data };
}
const db = function (sql, params) { return pool.query(sql, params); };
async function clearOtps() { await db("DELETE FROM patient_otp_requests WHERE mobile = ANY($1)", [TEST_MOBILES]); }

async function patientLogin(mobile) {
  await db("DELETE FROM patient_otp_requests WHERE mobile=$1", [mobile]);
  const sent = await call("POST", "/patient-auth/send-otp", null, { mobile: mobile });
  const ver = await call("POST", "/patient-auth/verify-otp", null, { mobile: mobile, otp: sent.data && sent.data.dev_otp });
  return ver;
}

// Expected status class per role for each endpoint: "ok" = 2xx, "bad" = 400 (allowed but invalid body), 403 = forbidden
const MATRIX = [
  // [method, url, body, { ROLE: expectation }]
  ["GET", "/dashboard/summary", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: "ok", PATIENT: 403 }],
  ["GET", "/patient-portal/summary", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: "ok" }],
  ["GET", "/dashboard/audit", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: "ok", PATIENT: 403 }],
  ["GET", "/users", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: "ok", PATIENT: 403 }],
  ["POST", "/users", {}, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: "bad", PATIENT: 403 }],
  ["PATCH", "/users/1/role", {}, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: "bad", PATIENT: 403 }],
  ["GET", "/patients", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  // Patient 1 is not referred to the specialist and not assigned to the navigator
  ["GET", "/patients/1", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: 404, NAVIGATOR: 404, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/patients/1/history", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: 404, NAVIGATOR: 404, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["POST", "/patients", {}, { HEALTH_WORKER: "bad", MEDICAL_OFFICER: "bad", SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/screenings", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/screenings/ai/analyses", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["POST", "/screenings", {}, { HEALTH_WORKER: 404, MEDICAL_OFFICER: 404, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["POST", "/screenings/1/review", {}, { HEALTH_WORKER: 403, MEDICAL_OFFICER: "bad", SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/referrals", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["POST", "/referrals", {}, { HEALTH_WORKER: 403, MEDICAL_OFFICER: "bad", SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/appointments", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/consultations", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["POST", "/consultations", {}, { HEALTH_WORKER: 403, MEDICAL_OFFICER: "bad", SPECIALIST: "bad", NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/investigations", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: "ok", SPECIALIST: "ok", NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/navigation", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: "ok", SPECIALIST: 403, NAVIGATOR: "ok", DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/navigation/health-worker-tasks", null, { HEALTH_WORKER: "ok", MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: 403 }],
  ["GET", "/patient-portal/me", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: "ok" }],
  ["GET", "/patient-portal/screenings", null, { HEALTH_WORKER: 403, MEDICAL_OFFICER: 403, SPECIALIST: 403, NAVIGATOR: 403, DISTRICT_ADMIN: 403, PATIENT: "ok" }],
];

function matches(status, expect) {
  if (expect === "ok") return status >= 200 && status < 300;
  if (expect === "bad") return status === 400;
  return status === expect;
}

async function run() {
  const startedAt = (await db("SELECT NOW() AS now")).rows[0].now;
  await clearOtps();
  await db("DELETE FROM login_attempts WHERE created_at > NOW() - INTERVAL '1 hour'");
  const health = await call("GET", "/health");
  check("PostgreSQL reachable through API (/health)", health.status === 200 && health.data.database === "connected", health.data);

  // ---------- 1-5. Staff accounts ----------
  const tokens = {};
  for (const s of STAFF) {
    const row = (await db("SELECT id, role, is_active FROM users WHERE email=$1", [s.email])).rows[0];
    check(s.role + ": account exists in PostgreSQL and is active", !!row && row.is_active && row.role === s.role, row);
    const ok = await call("POST", "/auth/login", null, { email: s.email, password: PASSWORD });
    check(s.role + ": login with Demo@123 accepted (200)", ok.status === 200 && !!ok.data.token, ok.status);
    if (ok.status !== 200) continue;
    const claims = jwt.verify(ok.data.token, process.env.JWT_SECRET);
    check(s.role + ": JWT has correct user id + role (id " + claims.id + ")", row && claims.id === row.id && claims.role === row.role && !!claims.jti && !!claims.exp, claims);
    const me = await call("GET", "/auth/me", ok.data.token);
    check(s.role + ": authenticated /auth/me works", me.status === 200 && me.data.user.role === s.role && me.data.user.id === row.id, me.data);
    const bad = await call("POST", "/auth/login", null, { email: s.email, password: "Wrong@123" });
    check(s.role + ": wrong password rejected (401)", bad.status === 401, bad.status);
    tokens[s.role] = ok.data.token;
  }
  check("Unknown email rejected (401)", (await call("POST", "/auth/login", null, { email: "nobody@aarogya.demo", password: PASSWORD })).status === 401);
  check("Missing credentials rejected (400)", (await call("POST", "/auth/login", null, {})).status === 400);
  check("No token -> 401", (await call("GET", "/patients")).status === 401);
  check("Tampered token -> 401", (await call("GET", "/patients", tokens.HEALTH_WORKER.slice(0, -3) + "abc")).status === 401);
  const forged = jwt.sign({ id: 5, role: "DISTRICT_ADMIN", name: "x" }, "not-the-real-secret", { expiresIn: "1h" });
  check("Token signed with a different secret -> 401", (await call("GET", "/users", forged)).status === 401);
  const expired = jwt.sign({ id: 5, role: "DISTRICT_ADMIN", name: "x" }, process.env.JWT_SECRET, { expiresIn: -10 });
  check("Expired token -> 401", (await call("GET", "/users", expired)).status === 401);
  const roleForged = jwt.sign({ id: 1, role: "DISTRICT_ADMIN", name: "x" }, process.env.JWT_SECRET, { expiresIn: "1h" });
  check("Token whose role does not match the database -> 401", (await call("GET", "/users", roleForged)).status === 401);

  // ---------- Inactive account ----------
  const tmpEmail = "inactive.test." + Date.now() + "@aarogya.demo";
  const created = await call("POST", "/users", tokens.DISTRICT_ADMIN, { full_name: "Inactive Test User", email: tmpEmail, password: "Temp@12345", role: "HEALTH_WORKER", phc: "PHC Kondapur" });
  check("Admin creates temporary user", created.status === 201, created.data);
  const tmpLogin = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  await call("PATCH", "/users/" + created.data.id + "/active", tokens.DISTRICT_ADMIN, { is_active: false });
  check("Inactive account: login rejected (403)", (await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" })).status === 403);
  check("Inactive account: existing session rejected (401)", (await call("GET", "/patients", tmpLogin.data.token)).status === 401);
  await call("PATCH", "/users/" + created.data.id + "/active", tokens.DISTRICT_ADMIN, { is_active: true });
  const relog = await call("POST", "/auth/login", null, { email: tmpEmail, password: "Temp@12345" });
  const roleChange = await call("PATCH", "/users/" + created.data.id + "/role", tokens.DISTRICT_ADMIN, { role: "NAVIGATOR" });
  check("Admin changes a user's role", roleChange.status === 200 && roleChange.data.role === "NAVIGATOR", roleChange.data);
  check("Role change invalidates the old session (401)", (await call("GET", "/patients", relog.data.token)).status === 401);
  check("Admin cannot deactivate own account (400)", (await call("PATCH", "/users/5/active", tokens.DISTRICT_ADMIN, { is_active: false })).status === 400);

  // ---------- 6. Patient OTP login ----------
  const cfg = await call("GET", "/patient-auth/config");
  check("Patient OTP config endpoint (dev_mode=" + (cfg.data && cfg.data.dev_mode) + ", sms_configured=" + (cfg.data && cfg.data.sms_configured) + ")", cfg.status === 200 && cfg.data.available === true, cfg.data);
  check("OTP: invalid mobile rejected (400)", (await call("POST", "/patient-auth/send-otp", null, { mobile: "12345" })).status === 400);
  const sent = await call("POST", "/patient-auth/send-otp", null, { mobile: "9000000001" });
  check("OTP: send for registered mobile (dev test OTP returned, labelled)", sent.status === 200 && /^\d{6}$/.test(sent.data.dev_otp) && sent.data.dev_mode === true && /DEVELOPMENT/.test(sent.data.dev_notice), sent.data);
  const stored = (await db("SELECT otp_hash FROM patient_otp_requests WHERE mobile='9000000001' ORDER BY id DESC LIMIT 1")).rows[0];
  check("OTP: database stores only a 64-char hash, not the OTP", stored && /^[0-9a-f]{64}$/.test(stored.otp_hash) && !stored.otp_hash.includes(sent.data.dev_otp), stored);
  const resend = await call("POST", "/patient-auth/send-otp", null, { mobile: "9000000001" });
  check("OTP: immediate resend blocked by cooldown (429 + retry_after)", resend.status === 429 && resend.data.code === "OTP_COOLDOWN" && resend.data.retry_after > 0, resend.data);
  const wrongOtp = sent.data.dev_otp === "000000" ? "111111" : "000000";
  const wrong = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9000000001", otp: wrongOtp });
  check("OTP: wrong code rejected (400, attempts_left=4)", wrong.status === 400 && wrong.data.attempts_left === 4, wrong.data);
  const good = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9000000001", otp: sent.data.dev_otp });
  check("OTP: correct code -> patient session", good.status === 200 && !!good.data.token, good.data);
  const pClaims = good.data.token ? jwt.verify(good.data.token, process.env.JWT_SECRET) : {};
  check("Patient JWT: role PATIENT, patient_id 1, account id matches patient_accounts", pClaims.role === "PATIENT" && pClaims.patient_id === 1 &&
    (await db("SELECT id FROM patient_accounts WHERE patient_id=1")).rows[0].id === pClaims.id, pClaims);
  check("OTP: code cannot be reused (400)", (await call("POST", "/patient-auth/verify-otp", null, { mobile: "9000000001", otp: sent.data.dev_otp })).status === 400);
  const p1 = good.data.token;
  tokens.PATIENT = p1;

  // Expiry
  await db("DELETE FROM patient_otp_requests WHERE mobile='9876500000'");
  const s2 = await call("POST", "/patient-auth/send-otp", null, { mobile: "9876500000" });
  await db("UPDATE patient_otp_requests SET expires_at=NOW() - INTERVAL '1 second' WHERE mobile='9876500000'");
  const exp = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9876500000", otp: s2.data.dev_otp });
  check("OTP: expired code rejected (400 OTP_EXPIRED)", exp.status === 400 && exp.data.code === "OTP_EXPIRED", exp.data);
  // Unregistered number: same send response, rejected only after phone ownership is proven
  await db("DELETE FROM patient_otp_requests WHERE mobile='9876500000'");
  const s3 = await call("POST", "/patient-auth/send-otp", null, { mobile: "9876500000" });
  check("OTP: send response for unregistered number is identical in shape (no enumeration)", s3.status === 200 && s3.data.message === sent.data.message, s3.data);
  const unreg = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9876500000", otp: s3.data.dev_otp });
  check("OTP: unregistered mobile -> 404 NOT_REGISTERED after verification", unreg.status === 404 && unreg.data.code === "NOT_REGISTERED", unreg.data);
  // Retry limit
  const s4 = await call("POST", "/patient-auth/send-otp", null, { mobile: "9876500001" });
  let last;
  for (let i = 0; i < 5; i++) last = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9876500001", otp: s4.data.dev_otp === "999999" ? "888888" : "999999" });
  check("OTP: 5th wrong attempt locks the code (429)", last.status === 429 && last.data.code === "OTP_ATTEMPTS", last.data);
  const afterLock = await call("POST", "/patient-auth/verify-otp", null, { mobile: "9876500001", otp: s4.data.dev_otp });
  check("OTP: correct code refused after lock (429)", afterLock.status === 429, afterLock.data);
  // Hourly limit
  await db("INSERT INTO patient_otp_requests (mobile, otp_hash, expires_at, created_at) SELECT '9876500002', repeat('0',64), NOW(), NOW() - INTERVAL '5 minutes' FROM generate_series(1,5)");
  const limited = await call("POST", "/patient-auth/send-otp", null, { mobile: "9876500002" });
  check("OTP: hourly request limit enforced (429 OTP_LIMIT)", limited.status === 429 && limited.data.code === "OTP_LIMIT", limited.data);

  // ---------- 7. Role matrix (backend enforcement) ----------
  for (const m of MATRIX) {
    for (const role of Object.keys(m[3])) {
      const r = await call(m[0], m[1], tokens[role], m[2]);
      const expect = m[3][role];
      check("RBAC " + role.padEnd(15) + " " + m[0] + " " + m[1] + " -> expected " + expect + ", got " + r.status, matches(r.status, expect), r.data && r.data.message);
    }
  }

  // ---------- 7a. Dashboard aggregate consistency and privacy ----------
  for (const staff of STAFF) {
    const summary = await call("GET", "/dashboard/summary", tokens[staff.role]);
    const d = summary.data || {};
    const chartRows = ["by_village", "by_phc", "monthly", "by_status", "referral_stats"]
      .flatMap(function (key) { return Array.isArray(d[key]) ? d[key] : []; });
    const serialized = JSON.stringify(d);
    const hasSensitiveFields = /"(?:patient_id|mobile|raw_response|raw_ai_response|clinical_impression|observations)"\s*:/.test(serialized);
    const checks = summary.status === 200 && d.counts &&
      chartRows.every(function (row) { return Number.isInteger(row.value); }) &&
      !hasSensitiveFields;
    if (staff.role === "DISTRICT_ADMIN") {
      const cohortQueries = await Promise.all([
        db("SELECT p.village AS name, COUNT(DISTINCT p.id)::int AS patient_count FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active GROUP BY p.village"),
        db("SELECT COALESCE(p.phc,'Unknown') AS name, COUNT(DISTINCT p.id)::int AS patient_count FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active GROUP BY p.phc"),
        db("SELECT TO_CHAR(DATE_TRUNC('month',s.screening_date),'YYYY-MM') AS name, COUNT(DISTINCT p.id)::int AS patient_count FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active GROUP BY 1"),
        db("SELECT s.status AS name, COUNT(DISTINCT p.id)::int AS patient_count FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE p.is_active GROUP BY s.status"),
        db("SELECT r.status AS name, COUNT(DISTINCT p.id)::int AS patient_count FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE p.is_active GROUP BY r.status"),
      ]);
      const groupKeys = ["by_village", "by_phc", "monthly", "by_status", "referral_stats"];
      const groupsCorrectlySuppressed = cohortQueries.every(function (result, index) {
        const expected = new Set(result.rows.filter(function (row) {
          return row.patient_count >= d.small_cell_threshold;
        }).map(function (row) { return row.name; }));
        const actual = new Set(d[groupKeys[index]].map(function (row) { return index === 2 ? row.month_key : row.name; }));
        return expected.size === actual.size && Array.from(expected).every(function (name) { return actual.has(name); });
      });
      check("DISTRICT_ADMIN summary suppresses small cells and patient-level fields",
        checks && d.small_cell_threshold >= 5 &&
        chartRows.every(function (row) { return !Object.prototype.hasOwnProperty.call(row, "patient_count"); }) &&
        groupsCorrectlySuppressed, d);
    } else {
      const sum = function (key) { return d[key].reduce(function (n, row) { return n + row.value; }, 0); };
      const scopeUser = (await db("SELECT id, phc FROM users WHERE email=$1", [staff.email])).rows[0];
      const scopeParams = [];
      const scope = "p.is_active" + scopeSql({ id: scopeUser.id, role: staff.role, phc: scopeUser.phc }, scopeParams, "p");
      const alertCounts = await db(`SELECT
        COUNT(*) FILTER (WHERE r.escalated_at IS NOT NULL AND r.status NOT IN ('COMPLETED','CLOSED'))::int AS escalated,
        COUNT(*) FILTER (WHERE r.due_by < CURRENT_DATE AND r.status NOT IN ('COMPLETED','CLOSED') AND r.assessment_completed_at IS NULL)::int AS overdue
        FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE ${scope}`, scopeParams);
      check(staff.role + " summary chart totals match scoped screening/referral totals and expose no patient fields",
        checks && sum("by_village") === d.counts.total_screenings &&
        sum("by_phc") === d.counts.total_screenings &&
        sum("by_status") === d.counts.total_screenings &&
        sum("referral_stats") === d.counts.referrals &&
        d.counts.escalated_referrals === alertCounts.rows[0].escalated &&
        d.counts.overdue_referrals === alertCounts.rows[0].overdue, d);
    }
  }

  // ---------- 8. Patient ownership ----------
  const me1 = await call("GET", "/patient-portal/me", p1);
  check("Patient 1 sees own profile only (AD-2026-00001)", me1.status === 200 && me1.data.patient.patient_code === "AD-2026-00001", me1.data);
  const patientClaims = jwt.verify(p1, process.env.JWT_SECRET);
  const patientSummary = await call("GET", "/patient-portal/summary", p1);
  const expectedPatientCounts = await db(`SELECT
    (SELECT COUNT(*)::int FROM screenings WHERE patient_id=$1) AS screenings,
    (SELECT COUNT(*)::int FROM screenings s WHERE s.patient_id=$1 AND NOT EXISTS (SELECT 1 FROM clinical_reviews c WHERE c.screening_id=s.id) AND s.status<>'DRAFT') AS awaiting_review,
    (SELECT COUNT(*)::int FROM appointments WHERE patient_id=$1 AND status=ANY($2) AND appointment_date>=CURRENT_DATE) AS upcoming_appointments,
    (SELECT COUNT(*)::int FROM referrals WHERE patient_id=$1 AND status NOT IN ('COMPLETED','CLOSED')) AS open_referrals,
    (SELECT COUNT(*)::int FROM investigations WHERE patient_id=$1 AND status NOT IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED')) AS pending_tests,
    (SELECT COUNT(*)::int FROM navigation_tasks WHERE patient_id=$1 AND status IN ('OPEN','IN_PROGRESS')) AS open_follow_ups`,
  [patientClaims.patient_id, ["REQUESTED", "CONFIRMED", "RESCHEDULED"]]);
  check("Patient summary counts match only the authenticated patient's PostgreSQL records",
    patientSummary.status === 200 && JSON.stringify(patientSummary.data.counts) === JSON.stringify(expectedPatientCounts.rows[0]),
    patientSummary.data);
  const p3Login = await patientLogin("9000000003");
  const p3 = p3Login.data.token;
  check("Patient 3 login", p3Login.status === 200 && !!p3, p3Login.data);
  const p3Screens = await call("GET", "/patient-portal/screenings", p3);
  const p3ScreenId = p3Screens.data[0] && p3Screens.data[0].id;
  check("Patient 3 sees own screening with MO review status", p3Screens.status === 200 && p3Screens.data.length >= 1 && p3Screens.data[0].review_decision, p3Screens.data);
  if (p3ScreenId) {
    const report = await call("GET", "/patient-portal/screenings/" + p3ScreenId, p3);
    check("Patient report excludes clinician-only notes and raw AI responses", report.status === 200 &&
      report.data.reviews.every(function (r) { return !Object.prototype.hasOwnProperty.call(r, "clinical_impression") &&
        !Object.prototype.hasOwnProperty.call(r, "observations"); }) &&
      report.data.ai_reports.every(function (a) { return !Object.prototype.hasOwnProperty.call(a, "raw_response"); }), report.data);
  }
  check("Patient 1 cannot open Patient 3's screening (404)", (await call("GET", "/patient-portal/screenings/" + p3ScreenId, p1)).status === 404);
  const p1Screens = await call("GET", "/patient-portal/screenings", p1);
  check("Patient 1 screening list contains only patient 1 data", p1Screens.data.every(function (s) { return s.id !== p3ScreenId; }), p1Screens.data);
  const p3Inv = await call("GET", "/patient-portal/investigations", p3);
  check("Patient 3 sees own biopsy status", p3Inv.status === 200 && p3Inv.data.length >= 1, p3Inv.data);
  const p1Inv = await call("GET", "/patient-portal/investigations", p1);
  check("Patient 1 sees none of patient 3's investigations", p1Inv.data.every(function (i) { return !p3Inv.data.some(function (x) { return x.id === i.id; }); }));
  if (p3Inv.data[0]) check("Patient 1 cannot download patient 3 report (404)", (await call("GET", "/patient-portal/investigations/" + p3Inv.data[0].id + "/report", p1)).status === 404);
  const p3Appts = await call("GET", "/patient-portal/appointments", p3);
  if (p3Appts.data[0]) check("Patient 1 cannot cancel patient 3's appointment (404)", (await call("PUT", "/patient-portal/appointments/" + p3Appts.data[0].id + "/cancel", p1)).status === 404);
  const p3Refs = await call("GET", "/patient-portal/referrals", p3);
  check("Patient 3 sees own referral + specialist", p3Refs.status === 200 && p3Refs.data.referrals.length >= 1 && !!p3Refs.data.referrals[0].specialist_name, p3Refs.data);
  check("Patient portal only returns explicitly released referral/consultation details",
    p3Refs.status === 200 && p3Refs.data.referrals.every(function (r) {
      return r.patient_released_at || (r.specialist_assessment === null && r.recommendation === null);
    }) && p3Refs.data.consultations.every(function (c) {
      return !!c.patient_released_at && !Object.prototype.hasOwnProperty.call(c, "notes");
    }), p3Refs.data);
  check("Patient 1 sees no other patient's referrals", (await call("GET", "/patient-portal/referrals", p1)).data.referrals.length === 0);
  check("Patient cannot use staff patient API for another patient (403)", (await call("GET", "/patients/3", p1)).status === 403);
  check("Patient cannot read staff image endpoint (403)", (await call("GET", "/images/1/file", p1)).status === 403);
  const notes = await call("GET", "/patient-portal/notifications", p3);
  check("Patient notifications built from own records", notes.status === 200 && notes.data.length > 0 && notes.data.every(function (n) { return !!n.type; }), notes.data);

  // Booking
  const date = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10);
  const hospital = "PHC Kondapur";
  const slots = await call("GET", "/patient-portal/slots?hospital=" + encodeURIComponent(hospital) + "&date=" + date, p1);
  check("Patient sees available slots", slots.status === 200 && slots.data.length > 0, slots.data);
  const book = await call("POST", "/patient-portal/appointments", p1, { hospital_name: hospital, appointment_date: date, appointment_time: slots.data[0], mode: "IN_PERSON" });
  check("Patient books appointment (REQUESTED)", book.status === 201 && book.data.status === "REQUESTED", book.data);
  const owner = (await db("SELECT patient_id FROM appointments WHERE id=$1", [book.data.id])).rows[0];
  check("Booked appointment is stored against patient 1 (not a client-supplied id)", owner && owner.patient_id === 1);
  const spoof = await call("POST", "/patient-portal/appointments", p1, { patient_id: 3, hospital_name: hospital, appointment_date: date, appointment_time: slots.data[1], mode: "VIDEO" });
  const spoofOwner = spoof.data && spoof.data.id ? (await db("SELECT patient_id FROM appointments WHERE id=$1", [spoof.data.id])).rows[0].patient_id : null;
  check("Client-supplied patient_id is ignored (stored as patient 1)", spoofOwner === 1, spoof.data);
  check("Same slot cannot be double-booked (409)", (await call("POST", "/patient-portal/appointments", p3, { hospital_name: hospital, appointment_date: date, appointment_time: slots.data[0] })).status === 409);
  check("Past date rejected (400)", (await call("POST", "/patient-portal/appointments", p1, { hospital_name: hospital, appointment_date: "2020-01-01", appointment_time: "09:00" })).status === 400);
  check("Patient cannot attach another patient's referral (404)", (await call("POST", "/patient-portal/appointments", p1, { hospital_name: hospital, appointment_date: date, appointment_time: slots.data[2], referral_id: 1 })).status === 404);
  const cancel = await call("PUT", "/patient-portal/appointments/" + book.data.id + "/cancel", p1);
  check("Patient cancels own appointment", cancel.status === 200 && cancel.data.status === "CANCELLED", cancel.data);
  if (spoof.data && spoof.data.id) await call("PUT", "/patient-portal/appointments/" + spoof.data.id + "/cancel", p1);

  // Shared family phone -> profile selection
  const hw = tokens.HEALTH_WORKER;
  const stampF = Date.now() % 100000;
  const fa = await call("POST", "/patients", hw, { full_name: "Family Test A " + stampF, age: 40, gender: "FEMALE", mobile: "9876500003", village: "Kondapur", phc: "PHC Kondapur" });
  const fb = await call("POST", "/patients", hw, { full_name: "Family Test B " + stampF, age: 12, gender: "MALE", mobile: "9876500003", village: "Kondapur", phc: "PHC Kondapur" });
  const fam = await patientLogin("9876500003");
  check("Shared mobile -> profile selection required (2 profiles)", fam.status === 200 && fam.data.requires_profile_selection && fam.data.profiles.length === 2, fam.data);
  check("Selection token is not an API session (401)", (await call("GET", "/patient-portal/me", fam.data.selection_token)).status === 401);
  check("Cannot select a profile not linked to the mobile (403)", (await call("POST", "/patient-auth/select-profile", null, { selection_token: fam.data.selection_token, patient_id: 1 })).status === 403);
  const pick = await call("POST", "/patient-auth/select-profile", null, { selection_token: fam.data.selection_token, patient_id: fb.data.id });
  check("Profile selection -> session for chosen patient", pick.status === 200 && pick.data.user.patient_id === fb.data.id, pick.data);
  check("Selection token is single-use (401)", (await call("POST", "/patient-auth/select-profile", null, { selection_token: fam.data.selection_token, patient_id: fa.data.id })).status === 401);
  const dupAccount = await patientLogin("9876500003");
  const pick2 = await call("POST", "/patient-auth/select-profile", null, { selection_token: dupAccount.data.selection_token, patient_id: fb.data.id });
  const accCount = (await db("SELECT COUNT(*)::int AS c FROM patient_accounts WHERE patient_id=$1", [fb.data.id])).rows[0].c;
  check("Second login reuses the same patient account (no duplicates)", pick2.status === 200 && accCount === 1 && pick2.data.user.id === pick.data.user.id);
  await call("DELETE", "/patients/" + fb.data.id, hw);
  check("Deactivated patient's session rejected (401)", (await call("GET", "/patient-portal/me", pick.data.token)).status === 401);

  // ---------- 9. Logout ----------
  for (const s of STAFF) {
    const t = tokens[s.role];
    const out = await call("POST", "/auth/logout", t);
    check(s.role + ": logout (200) and token revoked afterwards (401)", out.status === 200 && (await call("GET", "/auth/me", t)).status === 401);
  }
  const pOut = await call("POST", "/auth/logout", p1);
  check("PATIENT: logout (200) and token revoked afterwards (401)", pOut.status === 200 && (await call("GET", "/patient-portal/me", p1)).status === 401);
  const audit = (await db("SELECT COUNT(*)::int AS c FROM audit_events WHERE action IN ('PATIENT_LOGIN','PATIENT_LOGOUT') AND patient_account_id IS NOT NULL")).rows[0].c;
  check("Patient login/logout recorded in audit_events", audit >= 2);

  // ---------- Cleanup of temporary records ----------
  const bookedIds = [book.data && book.data.id, spoof.data && spoof.data.id].filter(Boolean);
  await db("DELETE FROM appointments WHERE id = ANY($1)", [bookedIds]);
  await db("DELETE FROM navigation_tasks WHERE patient_id=1 AND notes LIKE 'Patient requested an appointment online%' AND created_at >= $1", [startedAt]);
  // Audit history is append-only: temporary patients and the temporary user are deactivated (kept), not deleted
  await db("UPDATE patients SET is_active=FALSE WHERE id = ANY($1)", [[fa.data.id, fb.data.id].filter(Boolean)]);
  await db("UPDATE users SET is_active=FALSE WHERE id=$1", [created.data.id]);
  await db("DELETE FROM login_attempts WHERE created_at >= $1", [startedAt]);
  await clearOtps();

  console.log("\n" + passed + " passed, " + failed + " failed");
  await pool.end();
  process.exit(failed ? 1 : 0);
}
run().catch(async function (err) { console.error("Test run crashed:", err); await pool.end(); process.exit(1); });
