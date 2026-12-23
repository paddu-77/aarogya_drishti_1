const fs = require("fs");
const path = require("path");
const { query, pool } = require("../config/db");
const { scopeSql } = require("../utils/access");
const SMALL_CELL_THRESHOLD = require("../utils/smallCellThreshold");
const metrics = require("../utils/metrics");
const oralApi = require("../services/oralApiService");
const sms = require("../services/smsService");
const pkg = require("../package.json");

// Main dashboard numbers + charts (all from PostgreSQL). Counts cover active patients the user may access:
// own PHC (health worker), referred patients (specialist), assigned patients (navigator), everything (MO, district admin aggregates).
async function getSummary(req, res, next) {
  try {
    const params = [];
    const sc = "p.is_active" + (req.user.role === "DISTRICT_ADMIN" ? "" : scopeSql(req.user, params, "p"));
    const run = function (sql) { return query(sql, params); };
    const S = "FROM screenings s JOIN patients p ON p.id=s.patient_id WHERE " + sc;
    const R = "FROM referrals r JOIN patients p ON p.id=r.patient_id WHERE " + sc;
    const A = "FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE " + sc;
    const I = "FROM investigations i JOIN patients p ON p.id=i.patient_id WHERE " + sc;
    const T = "FROM navigation_tasks t JOIN patients p ON p.id=t.patient_id WHERE " + sc;
    const [counts, byVillage, byPhc, monthly, byStatus, referralStats] = await Promise.all([
      run(`SELECT
        (SELECT COUNT(*) FROM patients p WHERE ${sc})::int AS total_patients,
        (SELECT COUNT(*) ${S})::int AS total_screenings,
        (SELECT COUNT(*) ${S} AND s.screening_date=CURRENT_DATE)::int AS today_screenings,
        (SELECT COUNT(*) FROM ai_analyses x JOIN screenings s ON s.id=x.screening_id JOIN patients p ON p.id=s.patient_id WHERE ${sc})::int AS ai_analyses,
        (SELECT COUNT(*) ${S} AND s.status IN ('SUBMITTED','UNDER_REVIEW'))::int AS pending_reviews,
        (SELECT COUNT(*) ${S} AND EXISTS (SELECT 1 FROM clinical_reviews c WHERE c.screening_id=s.id))::int AS reviewed_cases,
        (SELECT COUNT(*) ${R})::int AS referrals,
        (SELECT COUNT(*) ${R} AND r.priority='URGENT' AND r.status NOT IN ('COMPLETED','CLOSED'))::int AS urgent_referrals,
        (SELECT COUNT(*) ${R} AND r.escalated_at IS NOT NULL AND r.status NOT IN ('COMPLETED','CLOSED'))::int AS escalated_referrals,
        (SELECT COUNT(*) ${R} AND r.due_by < CURRENT_DATE AND r.status NOT IN ('COMPLETED','CLOSED') AND r.assessment_completed_at IS NULL)::int AS overdue_referrals,
        (SELECT COUNT(*) ${A} AND a.status IN ('REQUESTED','CONFIRMED','RESCHEDULED') AND a.appointment_date>=CURRENT_DATE)::int AS upcoming_appointments,
        (SELECT COUNT(*) ${A} AND a.status='COMPLETED')::int AS completed_appointments,
        (SELECT COUNT(*) ${A} AND a.status='MISSED')::int AS missed_appointments,
        (SELECT COUNT(*) ${I} AND i.status IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED'))::int AS completed_diagnostics,
        (SELECT COUNT(*) ${I} AND i.status NOT IN ('REPORT_RECEIVED','CLINICIAN_REVIEWED'))::int AS pending_diagnostics,
        (SELECT COUNT(*) ${T} AND t.status IN ('OPEN','IN_PROGRESS'))::int AS pending_followups,
        (SELECT COUNT(*) ${T} AND t.status='DONE')::int AS completed_followups`),
      run("SELECT p.village AS name, COUNT(*)::int AS value, COUNT(DISTINCT p.id)::int AS patient_count " + S + " GROUP BY p.village ORDER BY value DESC"),
      run("SELECT COALESCE(p.phc,'Unknown') AS name, COUNT(*)::int AS value, COUNT(DISTINCT p.id)::int AS patient_count " + S + " GROUP BY p.phc ORDER BY value DESC"),
      run("SELECT TO_CHAR(DATE_TRUNC('month',s.screening_date),'Mon YY') AS name, TO_CHAR(DATE_TRUNC('month',s.screening_date),'YYYY-MM') AS month_key, COUNT(*)::int AS value, COUNT(DISTINCT p.id)::int AS patient_count " + S + " GROUP BY 1,2 ORDER BY 2"),
      run("SELECT s.status AS name, COUNT(*)::int AS value, COUNT(DISTINCT p.id)::int AS patient_count " + S + " GROUP BY s.status"),
      run("SELECT r.status AS name, COUNT(*)::int AS value, COUNT(DISTINCT p.id)::int AS patient_count " + R + " GROUP BY r.status"),
    ]);
    const isDistrictAdmin = req.user.role === "DISTRICT_ADMIN";
    const hideSmallCells = function (rows) {
      return rows
        .filter(function (row) { return !isDistrictAdmin || row.patient_count >= SMALL_CELL_THRESHOLD; })
        .map(function (row) {
          const visible = Object.assign({}, row);
          delete visible.patient_count;
          return visible;
        });
    };
    const out = {
      counts: counts.rows[0],
      by_village: hideSmallCells(byVillage.rows),
      by_phc: hideSmallCells(byPhc.rows),
      monthly: hideSmallCells(monthly.rows),
      by_status: hideSmallCells(byStatus.rows),
      referral_stats: hideSmallCells(referralStats.rows),
    };
    if (isDistrictAdmin) out.small_cell_threshold = SMALL_CELL_THRESHOLD;
    // Recent activity lists only the signed-in user's own actions (never other staff members' activity).
    // District admin gets aggregates only.
    if (req.user.role !== "DISTRICT_ADMIN") {
      const recent = await query(`SELECT a.action, a.entity, a.entity_id, a.created_at, u.full_name AS user_name FROM audit_events a
        LEFT JOIN users u ON u.id=a.user_id WHERE a.user_id=$1 AND a.action NOT IN ('LOGIN','LOGOUT','VIEW') ORDER BY a.created_at DESC LIMIT 8`, [req.user.id]);
      out.recent_activity = recent.rows;
    }
    res.json(out);
  } catch (err) { next(err); }
}

// GET /api/dashboard/audit?action=&user_id=&from=&to=&limit=  (District Admin only)
// Patient-portal actions show only the patient account number, never the patient's identity.
async function listAudit(req, res, next) {
  try {
    const params = [];
    let sql = `SELECT a.id, a.action, a.entity, a.entity_id, a.created_at, a.user_id, u.full_name AS user_name, u.role AS user_role,
      a.patient_account_id FROM audit_events a LEFT JOIN users u ON u.id=a.user_id WHERE 1=1`;
    if (req.query.action) { params.push(String(req.query.action)); sql += " AND a.action=$" + params.length; }
    if (req.query.user_id) { params.push(parseInt(req.query.user_id, 10) || 0); sql += " AND a.user_id=$" + params.length; }
    if (req.query.actor === "patient") sql += " AND a.patient_account_id IS NOT NULL";
    if (req.query.actor === "staff") sql += " AND a.user_id IS NOT NULL";
    if (req.query.from) { params.push(req.query.from); sql += " AND a.created_at >= $" + params.length + "::date"; }
    if (req.query.to) { params.push(req.query.to); sql += " AND a.created_at < $" + params.length + "::date + 1"; }
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
    params.push(limit);
    const r = await query(sql + " ORDER BY a.created_at DESC, a.id DESC LIMIT $" + params.length, params);
    const actions = await query("SELECT DISTINCT action FROM audit_events ORDER BY action");
    res.json({ events: r.rows, actions: actions.rows.map(function (x) { return x.action; }) });
  } catch (err) { next(err); }
}
// Live operations snapshot for District Admin. All values are measured in this process or probed now.
async function getOpsHealth(req, res, next) {
  try {
    const uploadsDir = path.join(__dirname, "../uploads");
    let storage = { path: "backend/uploads", accessible: false, file_count: null };
    try {
      const names = fs.readdirSync(uploadsDir);
      storage = { path: "backend/uploads", accessible: true, file_count: names.length };
    } catch (err) {
      storage = { path: "backend/uploads", accessible: false, file_count: null, error: err.code || "unreadable" };
    }

    let database = { connected: false, latency_ms: null };
    let migrations = [];
    let migrationsApplied = false;
    try {
      const dbStarted = Date.now();
      const m = await query("SELECT name FROM schema_migrations ORDER BY name");
      database = { connected: true, latency_ms: Date.now() - dbStarted };
      migrations = m.rows.map(function (r) { return r.name; });
      const expected = fs.readdirSync(path.join(__dirname, "../../database/migrations")).filter(function (name) { return name.endsWith(".sql"); });
      migrationsApplied = expected.every(function (name) { return migrations.includes(name); });
    } catch (err) {
      database = { connected: false, latency_ms: null, error: err.code || "query_failed" };
    }

    const ai = await oralApi.checkConnectivity();
    const runtime = metrics.snapshot();
    const recentErrors = runtime.recent.filter(function (row) { return row.status >= 400; }).slice(0, 25);

    res.json({
      generated_at: new Date().toISOString(),
      version: pkg.version,
      process: {
        pid: process.pid,
        node: process.version,
        uptime_s: runtime.process_uptime_s,
      },
      services: {
        api: { status: "ok" },
        database: Object.assign({
          status: database.connected ? "ok" : "error",
          pool_total: pool.totalCount,
          pool_idle: pool.idleCount,
          pool_waiting: pool.waitingCount,
          pool_max: pool.options && pool.options.max,
        }, database),
        ai: {
          configured: ai.configured,
          reachable: ai.reachable,
          status: !ai.configured ? "not_configured" : ai.reachable ? "ok" : "unreachable",
          is_demo: process.env.ORAL_API_IS_DEMO === "true",
          error: ai.error || null,
        },
        storage: Object.assign({ status: storage.accessible ? "ok" : "error" }, storage),
        sms: {
          configured: sms.isConfigured(),
          development_mode: sms.isDevMode(),
          status: sms.isDevMode() ? "development_mode" : sms.isConfigured() ? "configured" : "unavailable",
        },
      },
      migrations: { applied: migrationsApplied, names: migrations },
      performance: runtime.totals,
      collector: { since: runtime.collected_since, note: runtime.note },
      recent_requests: runtime.recent,
      recent_failures: recentErrors,
    });
  } catch (err) { next(err); }
}

module.exports = { getSummary, listAudit, getOpsHealth };
