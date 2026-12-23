// DESTRUCTIVE: drops all tables, recreates them, loads synthetic demo data and applies migrations.
// Usage: npm run setup-db   (for an existing database use `npm run migrate` instead)
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcrypt");
const { pool } = require("../config/db");
const { runMigrations } = require("./migrate");

async function setup() {
  const schema = fs.readFileSync(path.join(__dirname, "../../database/schema.sql"), "utf8");
  let seed = fs.readFileSync(path.join(__dirname, "../../database/seed.sql"), "utf8");
  const hash = await bcrypt.hash("Demo@123", 10);
  seed = seed.split("$HASH$").join(hash);
  await pool.query(schema);
  await pool.query(seed);
  const ran = await runMigrations(pool);
  console.log("Migrations applied: " + (ran.join(", ") || "none"));
  console.log("Database ready. Demo password for all accounts: Demo@123");
  await pool.end();
}
setup().catch(function (err) {
  console.error("Database setup failed:", err.message);
  process.exit(1);
});
