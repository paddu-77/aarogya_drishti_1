// Shared option lists (values match the database CHECK constraints)
export const HABITS = ["TOBACCO_CHEWING","GUTKHA","PAN_MASALA","ARECA_NUT","KHAINI","CIGARETTE","REVERSE_SMOKING","ALCOHOL","OTHER"];
export const SYMPTOMS = ["PERSISTENT_ULCER","WHITE_PATCHES","RED_PATCHES","MOUTH_PAIN","BURNING","DIFFICULTY_SWALLOWING","RESTRICTED_OPENING","ABNORMAL_GROWTH","BLEEDING"];
export const ORAL_VIEWS = ["TONGUE","INNER_CHEEK","GUMS","PALATE","FLOOR_OF_MOUTH"];
export const HOSPITALS = ["District Hospital Sangareddy","MNJ Cancer Hospital Hyderabad","Government Dental College Hyderabad","PHC Kondapur"];
export const APPT_STATUSES = ["REQUESTED","CONFIRMED","COMPLETED","MISSED","CANCELLED","RESCHEDULED"];
export const INV_STATUSES = ["ADVISED","SCHEDULED","SAMPLE_COLLECTED","REPORT_PENDING","REPORT_RECEIVED","CLINICIAN_REVIEWED"];
export const ROLES = ["HEALTH_WORKER","MEDICAL_OFFICER","SPECIALIST","NAVIGATOR","DISTRICT_ADMIN"];

// Set by LanguageProvider so dates follow the selected interface language
let dateLocale = "en-IN";
export function setDateLocale(locale) { dateLocale = locale; }

export function formatDate(value) {
  if (!value) return "-";
  return new Date(value).toLocaleDateString(dateLocale, { day: "2-digit", month: "short", year: "numeric" });
}
export function formatDateTime(value) {
  if (!value) return "-";
  return new Date(value).toLocaleString(dateLocale, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
export function formatMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(value || "");
  if (!match) return value || "-";
  return new Date(Number(match[1]), Number(match[2]) - 1, 1)
    .toLocaleDateString(dateLocale, { month: "short", year: "2-digit" });
}
