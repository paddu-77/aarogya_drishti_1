// Central error handler: converts errors into clean JSON responses.
// PostgreSQL error "detail" fields contain row values (patient data), so only the error code and route are logged.
const logger = require("../utils/logger");

function errorHandler(err, req, res, next) {
  if (err.code === "LIMIT_FILE_SIZE") return res.status(400).json({ message: "File is too large" });
  if (err.code === "23505") {
    if (err.constraint === "uq_slot") return res.status(409).json({ code: "SLOT_TAKEN", message: "This time slot was just booked. Please choose another slot" });
    if (err.constraint === "uq_appointments_patient_day") return res.status(409).json({ code: "DUPLICATE_APPOINTMENT", message: "This patient already has an active appointment at this hospital on that date" });
    if (err.constraint === "uq_patient_identity") return res.status(409).json({ code: "DUPLICATE_PATIENT", message: "This patient is already registered" });
    if (err.constraint === "uq_referrals_open") return res.status(409).json({ code: "DUPLICATE_REFERRAL", message: "This patient already has an open referral to this hospital and specialty" });
    return res.status(409).json({ message: "Duplicate record: this entry already exists" });
  }
  if (err.code === "23503") return res.status(400).json({ message: "Linked record not found" });
  if (err.code === "22001") return res.status(400).json({ message: "A value is too long" });
  if (err.code === "23514" || err.code === "22P02") return res.status(400).json({ message: "Invalid value entered" });
  if (err.code === "P0001") return res.status(409).json({ message: "This record cannot be changed (history is append-only)" });
  if (err.type === "entity.parse.failed") return res.status(400).json({ message: "Invalid JSON body" });
  if (err.code === "ECONNREFUSED" || err.code === "57P01" || err.code === "57P03" || err.code === "08006" || err.code === "08001" ||
      /Connection terminated|connect ECONNREFUSED|timeout exceeded when trying to connect/i.test(err.message || "")) {
    logger.error("database unavailable", { requestId: req.requestId, code: err.code || "DB_CONNECT", path: req.originalUrl.split("?")[0] });
    return res.status(503).json({ message: "Database is unavailable. Please try again later" });
  }
  if (err.status && err.status < 500) return res.status(err.status).json({ message: err.message });
  logger.error("unhandled error", {
    requestId: req.requestId, code: err.code, path: req.originalUrl.split("?")[0],
    errorName: err.name, stack: process.env.NODE_ENV === "production" ? undefined : String(err.stack || "").split("\n").slice(0, 4).join(" | "),
  });
  res.status(500).json({ message: "Server error", requestId: req.requestId });
}
module.exports = errorHandler;
