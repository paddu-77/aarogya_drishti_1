// Verifies the five development/demo staff accounts. Read-only by default.
// Usage: npm run verify:accounts            -> report only
//        npm run verify:accounts -- --create-missing -> also creates accounts that do not exist (never touches existing ones)
// DEVELOPMENT/DEMO ONLY: refuses to create accounts when NODE_ENV=production.
const bcrypt = require("bcrypt");
const { pool } = require("../config/db");

const DEMO_PASSWORD = "Demo@123";
const DEMO_ACCOUNTS = [
  { email: "worker@aarogya.demo", role: "HEALTH_WORKER", full_name: "Lakshmi Devi (ASHA)", phc: "PHC Kondapur" },
  { email: "officer@aarogya.demo", role: "MEDICAL_OFFICER", full_name: "Dr. Ravi Kumar", phc: "PHC Kondapur" },
  { email: "specialist@aarogya.demo", role: "SPECIALIST", full_name: "Dr. Anitha Rao", phc: "District Hospital" },
  { email: "navigator@aarogya.demo", role: "NAVIGATOR", full_name: "Suresh Babu", phc: "PHC Kondapur" },
  { email: "admin@aarogya.demo", role: "DISTRICT_ADMIN", full_name: "District Admin", phc: null },
];

async function verify() {
  const createMissing = process.argv.includes("--create-missing");
  if (createMissing && process.env.NODE_ENV === "production") throw new Error("Refusing to create demo accounts when NODE_ENV=production");
  const report = [];
  for (const acc of DEMO_ACCOUNTS) {
    const r = await pool.query("SELECT id, role, is_active, password_hash FROM users WHERE LOWER(email)=LOWER($1)", [acc.email]);
    if (r.rows.length > 1) { report.push({ email: acc.email, result: "DUPLICATE (" + r.rows.length + " rows)" }); continue; }
    let user = r.rows[0];
    let created = false;
    if (!user && createMissing) {
      const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
      const ins = await pool.query(
        "INSERT INTO users (full_name, email, password_hash, role, phc) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING RETURNING id, role, is_active, password_hash",
        [acc.full_name, acc.email, hash, acc.role, acc.phc]);
      user = ins.rows[0];
      created = Boolean(user);
    }
    if (!user) { report.push({ email: acc.email, expected_role: acc.role, result: "MISSING" }); continue; }
    const hashOk = /^\$2[aby]\$\d{2}\$/.test(user.password_hash);
    const pwOk = hashOk && (await bcrypt.compare(DEMO_PASSWORD, user.password_hash));
    const roleOk = user.role === acc.role;
    report.push({
      email: acc.email, id: user.id, role: user.role, role_ok: roleOk, active: user.is_active,
      bcrypt_hash: hashOk, demo_password_ok: pwOk,
      result: created ? "CREATED" : roleOk && hashOk && pwOk && user.is_active ? "VERIFIED" : "CHECK",
    });
  }
  console.table(report);
  const bad = report.filter(function (r) { return r.result !== "VERIFIED" && r.result !== "CREATED"; });
  if (bad.length) console.log("Accounts needing attention: " + bad.map(function (r) { return r.email + " (" + r.result + ")"; }).join(", ") +
    ". Existing passwords are never changed by this script.");
  return bad.length;
}

verify()
  .then(function (bad) { return pool.end().then(function () { process.exit(bad ? 1 : 0); }); })
  .catch(function (err) { console.error("Verification failed:", err.message); process.exit(1); });
