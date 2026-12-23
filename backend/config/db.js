const { Pool } = require("pg");
const crypto = require("crypto");
require("dotenv").config();
const logger = require("../utils/logger");

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const slowQueryMs = positiveInt(process.env.DB_SLOW_QUERY_MS, 250);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
  max: positiveInt(process.env.DB_POOL_MAX, 10),
  application_name: "aarogya-drishti-api",
});

pool.on("error", (err) => {
  logger.error("PostgreSQL pool error", { code: err.code });
  try { require("../utils/metrics").recordPoolError(); } catch (e) { /* metrics must never break the pool */ }
});

async function query(text, params) {
  const started = process.hrtime.bigint();
  try {
    return await pool.query(text, params);
  } finally {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    if (durationMs >= slowQueryMs) {
      const statementId = crypto.createHash("sha256").update(typeof text === "string" ? text : String(text.text || "")).digest("hex").slice(0, 16);
      logger.warn("slow database query", { statementId: statementId, durationMs: Math.round(durationMs) });
      try { require("../utils/metrics").recordSlowQuery(); } catch (e) { /* ignore */ }
    }
  }
}

module.exports = { pool, query };
