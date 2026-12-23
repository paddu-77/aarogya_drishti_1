// Applies database/migrations/*.sql in name order, once each. Non-destructive. Usage: npm run migrate
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");

const DIR = path.join(__dirname, "../../database/migrations");

async function runMigrations(client) {
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(200) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT NOW())");
  const done = await client.query("SELECT name FROM schema_migrations");
  const applied = done.rows.map(function (r) { return r.name; });
  const files = fs.readdirSync(DIR).filter(function (f) { return f.endsWith(".sql"); }).sort();
  const ran = [];
  for (const file of files) {
    if (applied.includes(file)) continue;
    const sql = fs.readFileSync(path.join(DIR, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      ran.push(file);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(file + ": " + err.message);
    }
  }
  return ran;
}

if (require.main === module) {
  runMigrations(pool)
    .then(function (ran) {
      console.log(ran.length ? "Applied: " + ran.join(", ") : "Database is up to date (no pending migrations)");
      return pool.end();
    })
    .catch(function (err) { console.error("Migration failed:", err.message); process.exit(1); });
}
module.exports = { runMigrations };
