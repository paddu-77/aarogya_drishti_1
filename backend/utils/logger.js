// Structured JSON logging (one line per event on stdout/stderr).
// Never pass patient data, request bodies, tokens or OTPs to the logger; known secret-looking keys are redacted anyway.
const crypto = require("crypto");
const metrics = require("./metrics");

const SECRET_KEYS = /password|token|secret|authorization|cookie|^otp$|^sig$|signature|^mobile$|^full_name$|^name$|^email$|api_?key/i;

function redact(value, depth) {
  if (value === null || value === undefined || typeof value !== "object" || (depth || 0) > 3) return value;
  const out = Array.isArray(value) ? [] : {};
  Object.keys(value).forEach(function (k) {
    out[k] = SECRET_KEYS.test(k) ? "[REDACTED]" : redact(value[k], (depth || 0) + 1);
  });
  return out;
}

function write(level, msg, fields) {
  const line = Object.assign({ ts: new Date().toISOString(), level: level, msg: msg }, redact(fields || {}));
  const text = JSON.stringify(line);
  if (level === "error" || level === "warn") process.stderr.write(text + "\n");
  else if (process.env.LOG_LEVEL !== "silent") process.stdout.write(text + "\n");
}

// Optional error monitoring: POST a minimal error summary (no request data) to ERROR_WEBHOOK_URL
function notifyMonitor(summary) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return;
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(summary), signal: AbortSignal.timeout(5000) })
    .catch(function () { /* monitoring must never break the request */ });
}

// Request log: method, path without query string (tokens/signatures never logged), status, duration, user id/role
function requestLogger(req, res, next) {
  req.requestId = req.headers["x-request-id"] && /^[\w-]{8,64}$/.test(req.headers["x-request-id"]) ? req.headers["x-request-id"] : crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  const start = process.hrtime.bigint();
  res.on("finish", function () {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const pathOnly = req.originalUrl.split("?")[0];
    write(res.statusCode >= 500 ? "error" : "info", "request", {
      requestId: req.requestId, method: req.method, path: pathOnly, status: res.statusCode,
      durationMs: Math.round(ms), userId: req.user ? req.user.id : undefined, role: req.user ? req.user.role : undefined,
    });
    metrics.recordRequest({ method: req.method, path: pathOnly, status: res.statusCode, durationMs: ms });
  });
  next();
}

module.exports = {
  info: function (msg, fields) { write("info", msg, fields); },
  warn: function (msg, fields) { write("warn", msg, fields); },
  error: function (msg, fields) { write("error", msg, fields); notifyMonitor({ ts: new Date().toISOString(), msg: msg, code: fields && fields.code, requestId: fields && fields.requestId }); },
  requestLogger: requestLogger,
  redact: redact,
};
