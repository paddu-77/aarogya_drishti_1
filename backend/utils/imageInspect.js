// Server-side prechecks: file signature, pixel dimensions, EXIF orientation (JPEG), and SHA-256 checksum.
// Pixel-level quality is independently measured by imageQuality.js.
const crypto = require("crypto");

const MIN_SIDE = Number(process.env.IMAGE_MIN_SIDE_PX || 480);
const MAX_SIDE = 10000;
const MAX_ASPECT = 3;

function detectType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

function pngSize(buf) {
  return buf.length >= 24 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : null;
}

function exifOrientation(buf, start, length) {
  // start points at "Exif\0\0"
  const tiff = start + 6;
  if (tiff + 8 > buf.length) return null;
  const le = buf.toString("ascii", tiff, tiff + 2) === "II";
  const r16 = function (o) { return le ? buf.readUInt16LE(o) : buf.readUInt16BE(o); };
  const r32 = function (o) { return le ? buf.readUInt32LE(o) : buf.readUInt32BE(o); };
  const ifd = tiff + r32(tiff + 4);
  if (ifd + 2 > start + length || ifd + 2 > buf.length) return null;
  const count = r16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > buf.length) break;
    if (r16(entry) === 0x0112) return r16(entry + 8);
  }
  return null;
}

function jpegInfo(buf) {
  let offset = 2, orientation = null;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) { offset++; continue; }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const len = buf.readUInt16BE(offset + 2);
    if (marker === 0xe1 && buf.toString("ascii", offset + 4, offset + 8) === "Exif") orientation = exifOrientation(buf, offset + 4, len - 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7), orientation: orientation };
    }
    offset += 2 + len;
  }
  return null;
}

// Returns { type, width, height, orientation, sha256, flags[], fatal } — fatal means the upload must be rejected
function inspect(buf, declaredMime) {
  const flags = [];
  const type = detectType(buf);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  if (!type) return { type: null, sha256: sha256, flags: ["UNSUPPORTED_FORMAT"], fatal: "File content is not a JPG or PNG image" };
  if (declaredMime && declaredMime !== type) flags.push("EXTENSION_MISMATCH");
  const info = type === "image/png" ? pngSize(buf) : jpegInfo(buf);
  if (!info || !info.width || !info.height) return { type: type, sha256: sha256, flags: ["UNREADABLE_DIMENSIONS"], fatal: "Image dimensions could not be read" };
  const shortSide = Math.min(info.width, info.height);
  const longSide = Math.max(info.width, info.height);
  let fatal = null;
  if (shortSide < MIN_SIDE) { flags.push("RESOLUTION_TOO_LOW"); fatal = "Image is too small (" + info.width + "×" + info.height + "); minimum side is " + MIN_SIDE + " px"; }
  if (longSide > MAX_SIDE) { flags.push("RESOLUTION_TOO_HIGH"); fatal = "Image dimensions are too large"; }
  if (longSide / shortSide > MAX_ASPECT) { flags.push("ASPECT_RATIO_INVALID"); fatal = fatal || "Image shape is not a valid oral photograph (aspect ratio above " + MAX_ASPECT + ":1)"; }
  // EXIF orientation 1 = upright. Other values mean the stored pixels are rotated/mirrored.
  if (info.orientation && info.orientation !== 1) flags.push("ORIENTATION_ROTATED");
  return { type: type, width: info.width, height: info.height, orientation: info.orientation || 1, sha256: sha256, flags: flags, fatal: fatal };
}

module.exports = { inspect, detectType, MIN_SIDE };
