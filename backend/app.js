// AAROGYA DRISHTI - Express server entry point
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { authenticate, authorize } = require("./middleware/auth");
const sms = require("./services/smsService");
const oralApi = require("./services/oralApiService");
const errorHandler = require("./middleware/errorHandler");
const logger = require("./utils/logger");
const { query } = require("./config/db");
const pkg = require("./package.json");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET === "replace_with_secure_secret") logger.warn("JWT_SECRET is weak or missing; set a strong value in backend/.env");
if (sms.isDevMode()) logger.warn("PATIENT_OTP_DEV_MODE is on: patient OTPs are returned to the browser and no SMS is sent. Never use in production.");
else if (!sms.isConfigured()) logger.warn("No SMS provider configured (SMS_PROVIDER): patient OTP login is unavailable.");
if (process.env.ORAL_API_IS_DEMO === "true") logger.warn("ORAL_API_IS_DEMO=true: AI results come from a demonstration service, not a clinical model.");

const app = express();
app.disable("x-powered-by");
// Behind a TLS reverse proxy (Caddy/nginx) set TRUST_PROXY=1 so client IPs (rate limits, audit) are correct
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(logger.requestLogger);
app.use(function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(self), camera=(self)");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (req.path.startsWith("/api/") && !req.path.startsWith("/api/files/serve")) res.setHeader("Cache-Control", "no-store");
  next();
});
const corsOrigins = String(process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map(function (origin) { return origin.trim().replace(/\/+$/, ""); })
  .filter(Boolean);
app.use(cors({ origin: corsOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

// Lightweight readiness check used by the offline synchronization engine; avoids probing external integrations.
app.get("/api/health/live", async function (req, res) {
  try {
    await query("SELECT 1");
    res.json({ status: "ok", database_connected: true });
  } catch (err) {
    logger.error("readiness check failed", { code: err.code });
    res.status(503).json({ status: "unavailable", database_connected: false });
  }
});

// Health check: database reachability, applied migrations, uptime and integration status (no secrets)
app.get("/api/health", async function (req, res) {
  try {
    const dbStarted = Date.now();
    const m = await query("SELECT name FROM schema_migrations ORDER BY name");
    const dbLatencyMs = Date.now() - dbStarted;
    const migrations = m.rows.map(function (r) { return r.name; });
    const expectedMigrations = fs.readdirSync(path.join(__dirname, "../database/migrations")).filter(function (name) { return name.endsWith(".sql"); });
    const migrationsApplied = expectedMigrations.every(function (name) { return migrations.includes(name); });
    const ai = await oralApi.checkConnectivity();
    const smsDevMode = sms.isDevMode();
    const smsConfigured = sms.isConfigured();
    const stunConfigured = String(process.env.VIDEO_STUN_URLS || "").split(",").some(function (value) { return /^(stun|stuns):/i.test(value.trim()) && !value.includes("@"); });
    const turnUrlsConfigured = String(process.env.VIDEO_TURN_URLS || "").split(",").some(function (value) { return /^(turn|turns):/i.test(value.trim()) && !value.includes("@"); });
    const turnConfigured = turnUrlsConfigured && !!process.env.VIDEO_TURN_SHARED_SECRET;
    const iceConfigured = stunConfigured || turnConfigured;
    const mfaRequiredRoles = String(process.env.MFA_REQUIRED_ROLES || "").split(",").map(function (value) { return value.trim().toUpperCase(); }).filter(Boolean);
    res.json({
      status: migrationsApplied && ai.reachable ? "ok" : "degraded",
      database: "connected",
      database_connected: true,
      db_latency_ms: dbLatencyMs,
      version: pkg.version,
      uptime_s: Math.round(process.uptime()),
      migrations: migrations,
      migrations_applied: migrationsApplied,
      integrations: {
        ai_api: Object.assign(ai, {
          status: !ai.configured ? "not_configured" : ai.reachable ? "reachable" : "unreachable",
          is_demo: process.env.ORAL_API_IS_DEMO === "true",
          provider: process.env.ORAL_API_PROVIDER || null,
        }),
        sms: {
          provider: sms.providerName() || null,
          development_mode: smsDevMode,
          configured: smsConfigured,
          connection: smsDevMode ? "development_mode" : smsConfigured ? "not_checked" : "unavailable",
        },
        video: {
          signaling: "available",
          signaling_storage: "single_instance_memory",
          ice_servers_configured: iceConfigured,
          stun_configured: stunConfigured,
          turn_configured: turnConfigured,
          external_ice: iceConfigured ? "configured_not_probed" : "unavailable",
          local_network_possible: true,
        },
        staff_mfa: {
          recommended_roles: String(process.env.MFA_RECOMMENDED_ROLES || "DISTRICT_ADMIN,MEDICAL_OFFICER,SPECIALIST").split(",").map(function (value) { return value.trim().toUpperCase(); }).filter(Boolean),
          required_roles: mfaRequiredRoles,
        },
      },
    });
  } catch (err) {
    logger.error("health check failed", { code: err.code });
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/patient-auth", require("./routes/patientAuthRoutes"));
app.use("/api/files", require("./routes/filesRoutes"));
// Every route below requires a valid JWT
app.use("/api/patient-portal", authenticate, authorize("PATIENT"), require("./routes/patientPortalRoutes"));
app.use("/api/users", authenticate, require("./routes/userRoutes"));
app.use("/api/patients", authenticate, require("./routes/patientRoutes"));
app.use("/api/screenings", authenticate, require("./routes/screeningRoutes"));
app.use("/api/images", authenticate, require("./routes/imageRoutes"));
app.use("/api/referrals", authenticate, require("./routes/referralRoutes"));
app.use("/api/appointments", authenticate, require("./routes/appointmentRoutes"));
app.use("/api/consultations", authenticate, require("./routes/consultationRoutes"));
app.use("/api/investigations", authenticate, require("./routes/investigationRoutes"));
app.use("/api/outcomes", authenticate, require("./routes/outcomeRoutes"));
app.use("/api/navigation", authenticate, require("./routes/navigationRoutes"));
app.use("/api/reminders", authenticate, require("./routes/reminderRoutes"));
app.use("/api/video", authenticate, require("./routes/videoRoutes"));
app.use("/api/dashboard", authenticate, require("./routes/dashboardRoutes"));

app.use(function (req, res) { res.status(404).json({ message: "Route not found" }); });
app.use(errorHandler);

process.on("unhandledRejection", function (reason) { logger.error("unhandled rejection", { errorName: reason && reason.name }); });

const PORT = process.env.PORT || 5001;
if (require.main === module) {
  app.listen(PORT, function () { logger.info("Aarogya Drishti API running", { port: Number(PORT) }); });
}
module.exports = app;
