// Prints the current database state (tables, staff accounts, patients, check constraints). Usage: node utils/inspectDb.js
const { pool } = require("../config/db");

async function inspect() {
  const tables = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1");
  console.log("Tables:", tables.rows.map(function (r) { return r.table_name; }).join(", "));
  const users = await pool.query("SELECT id, email, role, is_active FROM users ORDER BY id");
  console.table(users.rows);
  const patients = await pool.query("SELECT id, patient_code, full_name, phc, is_active FROM patients ORDER BY id");
  console.table(patients.rows);
  const checks = await pool.query(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint WHERE contype='c' AND connamespace='public'::regnamespace ORDER BY 1, 2`);
  checks.rows.forEach(function (c) { console.log(c.tbl + " | " + c.conname + " | " + c.def); });
  await pool.end();
}
inspect().catch(function (err) { console.error("Inspect failed:", err.message); process.exit(1); });
