// AES-256-GCM encryption for secrets stored in PostgreSQL (e.g. MFA seeds) and HMAC signing for short-lived file URLs.
const crypto = require("crypto");
const logger = require("./logger");

let warned = false;
function dataKey() {
  const raw = process.env.DATA_ENCRYPTION_KEY || "";
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  if (!warned) { logger.warn("DATA_ENCRYPTION_KEY not set (64 hex chars); deriving a key from JWT_SECRET"); warned = true; }
  return crypto.createHash("sha256").update("aarogya-data-key:" + (raw || process.env.JWT_SECRET || "")).digest();
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", dataKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

function decrypt(token) {
  const parts = String(token || "").split(":");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unsupported ciphertext");
  const decipher = crypto.createDecipheriv("aes-256-gcm", dataKey(), Buffer.from(parts[1], "base64"));
  decipher.setAuthTag(Buffer.from(parts[2], "base64"));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
}

function fileSigningKey() {
  return crypto.createHash("sha256").update("aarogya-file-url:" + (process.env.FILE_URL_SECRET || process.env.JWT_SECRET || "")).digest();
}

// Signed URL parameters bound to resource + user, valid for ttlSeconds
function signResource(resource, userKey, ttlSeconds) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto.createHmac("sha256", fileSigningKey()).update(resource + "|" + userKey + "|" + exp).digest("hex");
  return { exp: exp, u: userKey, sig: sig };
}

function verifyResource(resource, userKey, exp, sig) {
  if (!/^[0-9a-f]{64}$/.test(String(sig || "")) || !(Number(exp) > Math.floor(Date.now() / 1000))) return false;
  const expected = crypto.createHmac("sha256", fileSigningKey()).update(resource + "|" + userKey + "|" + exp).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(sig, "hex"));
}

module.exports = { encrypt, decrypt, signResource, verifyResource };
