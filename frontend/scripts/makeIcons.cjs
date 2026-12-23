// Generates the PWA icons in public/icons: blue -> teal gradient square with a simple white eye.
// Usage (from frontend/): node scripts/makeIcons.cjs
const fs = require("fs");
const path = require("path");
const { makePng } = require("../../backend/utils/syntheticImage.js");

const OUT = path.join(__dirname, "../public/icons");
const BLUE = [0x16, 0x60, 0xa8];
const TEAL = [0x0b, 0x7d, 0x83];
const IRIS = [0x0c, 0x3c, 0x6e];
const PUPIL = [0x0c, 0x2f, 0x52];
const WHITE = [255, 255, 255];
const SAMPLES = 4; // 4x4 supersampling for smooth edges

function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// eyeScale = eye width as a share of the icon (maskable icons keep the eye inside the 80% safe zone)
function iconPixel(size, eyeScale) {
  const cx = size / 2, cy = size / 2;
  const halfW = size * eyeScale / 2, halfH = halfW * 0.56;
  const iris = halfH * 0.78, pupil = iris * 0.45, shine = iris * 0.2;
  function colourAt(x, y) {
    const bg = mix(BLUE, TEAL, (x + y) / (2 * size));
    const nx = (x - cx) / halfW, ny = (y - cy) / halfH;
    if (Math.abs(nx) > 1 || Math.abs(ny) > 1 - nx * nx) return bg; // almond: two parabolic lids
    const d = Math.hypot(x - cx, y - cy);
    if (Math.hypot(x - (cx + iris * 0.35), y - (cy - iris * 0.35)) < shine) return WHITE;
    if (d < pupil) return PUPIL;
    if (d < iris) return mix(IRIS, TEAL, d / iris * 0.6);
    return WHITE;
  }
  return function (x, y) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const c = colourAt(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES);
        r += c[0]; g += c[1]; b += c[2];
      }
    }
    const n = SAMPLES * SAMPLES;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  };
}

const ICONS = [
  { file: "icon-192.png", size: 192, eye: 0.72 },
  { file: "icon-512.png", size: 512, eye: 0.72 },
  { file: "icon-maskable-512.png", size: 512, eye: 0.56 },
  { file: "apple-touch-icon.png", size: 180, eye: 0.66 },
];

fs.mkdirSync(OUT, { recursive: true });
for (const icon of ICONS) {
  const png = makePng(icon.size, icon.size, iconPixel(icon.size, icon.eye));
  fs.writeFileSync(path.join(OUT, icon.file), png);
  console.log("wrote public/icons/" + icon.file + " (" + png.length + " bytes)");
}
