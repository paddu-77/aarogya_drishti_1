// Generates synthetic PNG test images (no real patient photographs) for automated tests and app icons.
const zlib = require("zlib");

const CRC_TABLE = (function () {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// pixel(x, y) -> [r, g, b]
function makePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const p = pixel(x, y), o = y * (width * 3 + 1) + 1 + x * 3;
      raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Synthetic "oral cavity" style scene: pink mucosa texture with a pale patch (purely illustrative, not a real photo)
function demoOral(width, height, opts) {
  const o = opts || {};
  return makePng(width || 640, height || 480, function (x, y) {
    const noise = o.blur ? 0 : ((x * 7 + y * 13) % 17) * 3;
    let r = 200 + noise, g = 110 + noise / 2, b = 120 + noise / 2;
    const dx = x - (width || 640) * 0.6, dy = y - (height || 480) * 0.5;
    if (dx * dx / 4 + dy * dy < 1600) { r = 235; g = 228; b = 220; }
    if (o.dark) { r = r * 0.12; g = g * 0.12; b = b * 0.12; }
    if (o.glare && x > 200 && x < 420 && y > 120 && y < 330) { r = 255; g = 255; b = 255; }
    return [Math.min(255, r | 0), Math.min(255, g | 0), Math.min(255, b | 0)];
  });
}

module.exports = { makePng, demoOral };
