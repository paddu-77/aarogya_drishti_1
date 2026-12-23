// Verifies translation coverage. Usage: npm run check:i18n
// 1. Every t("key") used in src/ exists in en.js and te.js
// 2. en.js and te.js have the same keys (te may add "srv.*" server-message translations)
// 3. Every value of each coded family (statuses, notifications, ...) has a translation
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import en from "../src/translations/en.js";
import te from "../src/translations/te.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const problems = [];

// Merge feature modules exactly like LanguageContext does
const moduleDir = path.join(root, "translations/modules");
if (fs.existsSync(moduleDir)) {
  for (const f of fs.readdirSync(moduleDir).filter(function (x) { return x.endsWith(".js"); })) {
    const m = (await import("../src/translations/modules/" + f)).default || {};
    for (const k of Object.keys(m.en || {})) if (k in en && en[k] !== m.en[k]) problems.push("module " + f + " overrides existing en key: " + k);
    Object.assign(en, m.en || {});
    Object.assign(te, m.te || {});
  }
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(function (d) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === "translations" ? [] : walk(p);
    return d.name.endsWith(".js") ? [p] : [];
  });
}

const used = new Set();
for (const file of walk(root)) {
  const src = fs.readFileSync(file, "utf8");
  for (const m of src.matchAll(/\bt\("([^"]+)"/g)) {
    if (!m[1].endsWith(".")) used.add(m[1]);
  }
}
for (const key of used) {
  if (!(key in en)) problems.push("missing in en.js: " + key);
  if (!(key in te)) problems.push("missing in te.js: " + key);
}

for (const key of Object.keys(en)) if (!(key in te)) problems.push("en key not translated in te.js: " + key);
for (const key of Object.keys(te)) if (!(key in en) && !key.startsWith("srv.")) problems.push("te key not in en.js: " + key);

const ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR", "DISTRICT_ADMIN"];
const STATUSES = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "REVIEWED", "RECAPTURE_REQUESTED", "DEFERRED", "REFERRED", "REQUESTED", "CONFIRMED",
  "COMPLETED", "MISSED", "CANCELLED", "RESCHEDULED", "CREATED", "ACCEPTED", "IN_PROGRESS", "CLOSED", "ADVISED", "SCHEDULED", "SAMPLE_COLLECTED",
  "REPORT_PENDING", "REPORT_RECEIVED", "CLINICIAN_REVIEWED", "OPEN", "DONE", "UNREACHABLE", "SUCCESS", "FAILED", "PENDING", "ACCEPTABLE", "POOR",
  "ACTIVE", "INACTIVE", "LOW", "MEDIUM", "HIGH", "URGENT"];
const families = {
  "dash.title.": ROLES, "dash.queue.": ROLES.slice(0, 4), "st.": STATUSES,
  "decision.": ["AGREE_WITH_AI", "DISAGREE_WITH_AI", "NO_AI_REVIEWED", "RECAPTURE", "DEFER"],
  "mode.": ["IN_PERSON", "VIDEO"], "gender.": ["MALE", "FEMALE", "OTHER"], "priority.": ["LOW", "MEDIUM", "HIGH", "URGENT"],
  "task.": ["CONTACT", "TRANSPORT", "REMINDER", "INVESTIGATION", "TREATMENT_LINKAGE"],
  "taskHelp.": ["CONTACT", "TRANSPORT", "REMINDER", "INVESTIGATION", "TREATMENT_LINKAGE"],
  "q.": ["blurred", "dark", "overexposed", "lowRes", "unreadable"],
  "review.": ["inProgress", "awaiting", "recapture", "deferred", "done"],
  "aiReport.": ["notRun", "pendingReview", "failed", "available", "notRunText", "pendingReviewText", "failedText", "availableText"],
  "tl.": ["REGISTRATION", "CONSENT", "SCREENING", "PHOTO", "AI_ANALYSIS", "MO_REVIEW", "REFERRAL", "APPOINTMENT", "CONSULTATION", "DIAGNOSTIC", "FOLLOW_UP"],
  "tlType.": ["REGISTRATION", "CONSENT", "SCREENING", "PHOTO", "AI_ANALYSIS", "MO_REVIEW", "REFERRAL", "APPOINTMENT", "CONSULTATION", "DIAGNOSTIC", "FOLLOW_UP"],
  "faq.": ["book.q", "book.a", "report.q", "report.a", "ai.q", "ai.a", "update.q", "update.a", "privacy.q", "privacy.a", "language.q", "language.a"],
  "notif.": ["APPOINTMENT_UPCOMING", "APPOINTMENT_CONFIRMED", "APPOINTMENT_RESCHEDULED", "APPOINTMENT_CANCELLED", "APPOINTMENT_MISSED", "SCREENING_REVIEWED",
    "REFERRAL_CREATED", "REFERRAL_ACCEPTED", "REFERRAL_IN_PROGRESS", "REFERRAL_COMPLETED", "REFERRAL_CLOSED", "INVESTIGATION_ADVISED", "INVESTIGATION_SCHEDULED",
    "INVESTIGATION_SAMPLE_COLLECTED", "INVESTIGATION_REPORT_PENDING", "INVESTIGATION_REPORT_RECEIVED", "INVESTIGATION_CLINICIAN_REVIEWED", "FOLLOW_UP_DUE"],
  "action.": ["LOGIN", "LOGOUT", "CREATE", "UPDATE", "DEACTIVATE", "CONSENT", "UPLOAD", "DELETE", "AI_ANALYZE", "SUBMIT", "REVIEW", "SET_ACTIVE", "SET_ROLE",
    "PATIENT_LOGIN", "PATIENT_LOGOUT", "PATIENT_BOOK_APPOINTMENT", "PATIENT_CANCEL_APPOINTMENT", "PATIENT_VIEW_REPORT"],
  "entity.": ["users", "patients", "screenings", "images", "referrals", "appointments", "consultations", "investigations", "navigation_tasks"],
  "err.": ["CREDENTIALS_REQUIRED", "INVALID_CREDENTIALS", "ACCOUNT_DISABLED", "INVALID_MOBILE", "INVALID_OTP_FORMAT", "SMS_NOT_CONFIGURED", "OTP_COOLDOWN",
    "OTP_LIMIT", "SMS_FAILED", "OTP_EXPIRED", "OTP_ATTEMPTS", "OTP_INCORRECT", "NOT_REGISTERED", "SELECTION_EXPIRED", "PROFILE_NOT_LINKED",
    "INVALID_HOSPITAL", "INVALID_DATE", "INVALID_SLOT", "TOO_MANY_REQUESTS", "SLOT_TAKEN", "CANNOT_CANCEL", "generic", "timeout", "network", "forbidden", "unauthorized"],
  "": ROLES.concat(["TOBACCO_CHEWING", "GUTKHA", "PAN_MASALA", "ARECA_NUT", "KHAINI", "CIGARETTE", "REVERSE_SMOKING", "ALCOHOL", "OTHER", "PERSISTENT_ULCER",
    "WHITE_PATCHES", "RED_PATCHES", "MOUTH_PAIN", "BURNING", "DIFFICULTY_SWALLOWING", "RESTRICTED_OPENING", "ABNORMAL_GROWTH", "BLEEDING",
    "TONGUE", "INNER_CHEEK", "GUMS", "PALATE", "FLOOR_OF_MOUTH"]),
};
for (const prefix of Object.keys(families)) {
  for (const v of families[prefix]) {
    if (!(prefix + v in en)) problems.push("family key missing in en.js: " + prefix + v);
    if (!(prefix + v in te)) problems.push("family key missing in te.js: " + prefix + v);
  }
}

// Placeholders must match between languages
for (const key of Object.keys(en)) {
  if (!(key in te)) continue;
  const a = (en[key].match(/\{\w+\}/g) || []).sort().join();
  const b = (te[key].match(/\{\w+\}/g) || []).sort().join();
  if (a !== b) problems.push("placeholder mismatch for " + key + ": en[" + a + "] te[" + b + "]");
}

console.log("Static keys used in code: " + used.size + " | en keys: " + Object.keys(en).length + " | te keys: " + Object.keys(te).length);
if (problems.length) { console.log(problems.join("\n")); console.log("\n" + problems.length + " problem(s)"); process.exit(1); }
console.log("Translation check passed: every key has English and Telugu text.");
