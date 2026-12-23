// RFC 6238 TOTP (SHA-1, 6 digits, 30 s) compatible with Google Authenticator, Microsoft Authenticator, FreeOTP.
const crypto = require("crypto");
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of String(str).toUpperCase().replace(/=+$/, "")) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

function hotp(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = h[h.length - 1] & 15;
  const code = ((h[offset] & 127) << 24 | h[offset + 1] << 16 | h[offset + 2] << 8 | h[offset + 3]) % 1000000;
  return String(code).padStart(6, "0");
}

function generate(secret, time) { return hotp(secret, Math.floor((time || Date.now()) / 30000)); }

// Accepts the current step and one step either side (clock drift)
function verify(secret, code) {
  if (!/^[0-9]{6}$/.test(String(code || ""))) return false;
  const step = Math.floor(Date.now() / 30000);
  for (let d = -1; d <= 1; d++) {
    const a = Buffer.from(hotp(secret, step + d));
    if (crypto.timingSafeEqual(a, Buffer.from(String(code)))) return true;
  }
  return false;
}

function newSecret() { return base32Encode(crypto.randomBytes(20)); }

module.exports = { newSecret, generate, verify, base32Encode, base32Decode };
