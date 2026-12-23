const bcrypt = require("bcrypt");
const { query } = require("../config/db");
const { requireFields } = require("../utils/validate");
const { logAudit } = require("../utils/audit");

async function listUsers(req, res, next) {
  try {
    const params = [];
    let sql = "SELECT id, full_name, email, role, phc, is_active, created_at FROM users";
    if (req.query.role) { params.push(req.query.role); sql += " WHERE role = $1"; }
    const result = await query(sql + " ORDER BY id", params);
    res.json(result.rows);
  } catch (err) { next(err); }
}

async function createUser(req, res, next) {
  try {
    const error = requireFields(req.body, ["full_name", "email", "password", "role"]);
    if (error) return res.status(400).json({ message: error });
    if (!ROLES.includes(req.body.role)) return res.status(400).json({ code: "INVALID_ROLE", message: "Invalid role" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(req.body.email).trim())) return res.status(400).json({ code: "INVALID_EMAIL", message: "Enter a valid email address" });
    if (String(req.body.password).length < 8) return res.status(400).json({ message: "Password must be at least 8 characters" });
    const hash = await bcrypt.hash(req.body.password, 10);
    const result = await query(
      "INSERT INTO users (full_name,email,password_hash,role,phc) VALUES ($1,$2,$3,$4,$5) RETURNING id, full_name, email, role, phc, is_active",
      [req.body.full_name, req.body.email.toLowerCase().trim(), hash, req.body.role, req.body.phc || null]
    );
    await logAudit(req.user.id, "CREATE", "users", result.rows[0].id);
    res.status(201).json(result.rows[0]);
  } catch (err) { next(err); }
}

const ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR", "DISTRICT_ADMIN"];

// PATCH /api/users/:id/role { role }  (role management). Takes effect immediately: the user's
// existing session is rejected by authenticate() because its token role no longer matches.
async function setUserRole(req, res, next) {
  try {
    if (!ROLES.includes(req.body.role)) return res.status(400).json({ message: "Invalid role" });
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ message: "You cannot change your own role" });
    const result = await query("UPDATE users SET role=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, email, role, phc, is_active",
      [req.body.role, req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ message: "User not found" });
    await logAudit(req.user.id, "SET_ROLE", "users", req.params.id, { role: req.body.role });
    res.json(result.rows[0]);
  } catch (err) { next(err); }
}

async function setUserActive(req, res, next) {
  try {
    if (Number(req.params.id) === req.user.id && !req.body.is_active) return res.status(400).json({ message: "You cannot deactivate your own account" });
    const result = await query("UPDATE users SET is_active=$1, updated_at=NOW() WHERE id=$2 RETURNING id, is_active",
      [!!req.body.is_active, req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ message: "User not found" });
    await logAudit(req.user.id, "SET_ACTIVE", "users", req.params.id, { is_active: !!req.body.is_active });
    res.json(result.rows[0]);
  } catch (err) { next(err); }
}

// Simple list of specialists, used in referral forms (any logged-in clinician)
async function listSpecialists(req, res, next) {
  try {
    const result = await query("SELECT id, full_name, phc FROM users WHERE role='SPECIALIST' AND is_active ORDER BY full_name");
    res.json(result.rows);
  } catch (err) { next(err); }
}

// Active patient navigators, used when a Medical Officer assigns follow-up on a referral
async function listNavigators(req, res, next) {
  try {
    const result = await query("SELECT id, full_name, phc FROM users WHERE role='NAVIGATOR' AND is_active ORDER BY full_name");
    res.json(result.rows);
  } catch (err) { next(err); }
}
module.exports = { listUsers, createUser, setUserActive, setUserRole, listSpecialists, listNavigators };
