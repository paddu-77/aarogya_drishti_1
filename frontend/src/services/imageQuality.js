function decodeWithImageElement(file) {
  return new Promise(function (resolve, reject) {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("unreadable")); };
    img.src = url;
  });
}

function decodeImage(file) {
  if (typeof window.createImageBitmap === "function") {
    return window.createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () { return decodeWithImageElement(file); });
  }
  return decodeWithImageElement(file);
}

export async function checkQuality(file, minSide) {
  minSide = minSide || 480;
  let source;
  try { source = await decodeImage(file); } catch (e) { return { reject: "UNREADABLE", flags: [], status: "POOR" }; }
  const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
  const shortSide = Math.min(width, height), longSide = Math.max(width, height);
  let reject = null;
  if (!shortSide) reject = "UNREADABLE";
  else if (shortSide < minSide) reject = "RESOLUTION_TOO_LOW";
  else if (longSide > 10000) reject = "RESOLUTION_TOO_HIGH";
  else if (longSide / shortSide > 3) reject = "ASPECT_RATIO_INVALID";
  if (reject) { if (source.close) source.close(); return { reject: reject, width: width, height: height, flags: [reject], status: "POOR" }; }

  const size = 200;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, size, size);
  if (source.close) source.close();
  const data = ctx.getImageData(0, 0, size, size).data;
  const gray = [];
  let total = 0, glare = 0;
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i], green = data[i + 1], blue = data[i + 2];
    const value = 0.299 * red + 0.587 * green + 0.114 * blue;
    gray.push(value); total += value;
    const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
    if (value > 245 && high > 0 && (high - low) / high < 0.15) glare++;
  }
  const brightness = total / gray.length;
  let sum = 0, sumSquared = 0, count = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      const laplacian = gray[i - size] + gray[i + size] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      sum += laplacian; sumSquared += laplacian * laplacian; count++;
    }
  }
  const mean = sum / count;
  const sharpness = sumSquared / count - mean * mean;
  const glarePct = Math.round(glare / gray.length * 1000) / 10;
  const flags = [];
  if (sharpness < 60) flags.push("BLURRED");
  if (brightness < 50) flags.push("TOO_DARK");
  if (brightness > 225) flags.push("OVEREXPOSED");
  if (glarePct > 8) flags.push("GLARE");
  return { width: width, height: height, sharpness: Math.round(sharpness), brightness: Math.round(brightness),
    glare_pct: glarePct, flags: flags, status: flags.length ? "POOR" : "ACCEPTABLE", reject: null };
}

export async function sha256Hex(blob) {
  if (!(window.crypto && window.crypto.subtle)) return null;
  const digest = await window.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}

const PROBLEM_EN = { BLURRED: "image looks blurred", TOO_DARK: "image is too dark", OVEREXPOSED: "image is over-exposed", GLARE: "glare / reflection on the mucosa" };
export function qualityNotesEnglish(q) {
  const problems = q.flags.map(function (f) { return PROBLEM_EN[f]; }).filter(Boolean);
  return "sharpness=" + q.sharpness + ", brightness=" + q.brightness + ", glare=" + q.glare_pct + "%, size=" + q.width + "x" + q.height +
    (problems.length ? ", " + problems.join("; ") : "");
}
