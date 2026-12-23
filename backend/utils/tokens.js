// JWT helpers. Every token gets a unique jti so it can be revoked on logout.
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { query } = require("../config/db");

function signToken(payload, expiresIn) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: expiresIn, jwtid: crypto.randomUUID() });
}

function verifyToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET);
}

async function revokeToken(decoded) {
  if (!decoded || !decoded.jti || !decoded.exp) return false;
  const inserted = await query("INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, TO_TIMESTAMP($2)) ON CONFLICT (jti) DO NOTHING RETURNING jti", [decoded.jti, decoded.exp]);
  await query("DELETE FROM revoked_tokens WHERE expires_at < NOW()");
  return inserted.rows.length === 1;
}

async function isRevoked(jti) {
  if (!jti) return false;
  const r = await query("SELECT 1 FROM revoked_tokens WHERE jti=$1", [jti]);
  return r.rows.length > 0;
}

module.exports = { signToken, verifyToken, revokeToken, isRevoked };
