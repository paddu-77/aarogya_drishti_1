// LOCAL DEMONSTRATION STUB for the oral AI API contract. It is NOT a trained model and makes NO medical inference.
// It exists so the full pipeline (request, validation, storage, display, failure handling) can be exercised offline.
// Outcome rule (documented in every response): a deterministic function of the image's SHA-256, or DEMO_AI_FORCE_OUTCOME.
// Start: node demo-ai/server.js   (port DEMO_AI_PORT, default 5055; requires header x-api-key = DEMO_AI_KEY)
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const crypto = require("crypto");
const express = require("express");
const multer = require("multer");

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } });
const KEY = process.env.DEMO_AI_KEY || "demo-local-key";
const PORT = Number(process.env.DEMO_AI_PORT || 5055);
let failNext = 0; // test hook: POST /control/fail-next {count} makes the next N calls return HTTP 503

app.use(express.json({ limit: "8mb" }));
app.get("/health", function (req, res) { res.json({ status: "ok", service: "aarogya-demo-ai-stub" }); });
app.post("/control/fail-next", function (req, res) {
  if (req.headers["x-api-key"] !== KEY) return res.status(401).json({ error: "invalid api key" });
  failNext = Math.max(0, Number(req.body.count || 0)); res.json({ fail_next: failNext });
});

app.post("/analyze", upload.single(process.env.ORAL_API_IMAGE_FIELD || "file"), function (req, res) {
  if (req.headers["x-api-key"] !== KEY) return res.status(401).json({ error: "invalid api key" });
  if (failNext > 0) { failNext--; return res.status(503).json({ error: "demo stub: simulated outage" }); }
  const buf = req.file ? req.file.buffer : req.body && req.body.file ? Buffer.from(String(req.body.file), "base64") : null;
  if (!buf || buf.length < 100) return res.status(400).json({ error: "no image received" });
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const forced = process.env.DEMO_AI_FORCE_OUTCOME;
  const bucket = parseInt(sha.slice(0, 2), 16) % 3;
  const label = forced || ["suspicious_for_clinical_review", "no_suspicious_finding", "suspicious_for_clinical_review"][bucket];
  res.json({
    provider: "Aarogya Drishti local demo stub",
    model_version: "demo-stub-0.1.0",
    model_provenance: "Deterministic rule on image SHA-256; not trained on any clinical data; for pipeline demonstration only.",
    demo: true,
    label: label,
    score: Number((parseInt(sha.slice(2, 6), 16) / 65535).toFixed(3)),
    image_sha256: sha,
    supports_localization: false,
    analysed_at: new Date().toISOString(),
    notice: "DEMONSTRATION OUTPUT - NOT A MEDICAL RESULT",
  });
});

if (require.main === module) app.listen(PORT, function () { console.log("Demo AI stub listening on " + PORT + " (NOT a medical model)"); });
module.exports = app;
