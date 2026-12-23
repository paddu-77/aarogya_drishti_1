const sharp = require("sharp");

const MIN_SIDE = Number(process.env.IMAGE_MIN_SIDE_PX || 480);
const MAX_SIDE = 10000;
const MAX_ASPECT = 3;
const SAMPLE_SIDE = 200;

async function inspectImage(buffer, declaredMime) {
  try {
    const image = sharp(buffer, { failOn: "error", limitInputPixels: 100000000 });
    const meta = await image.metadata();
    const type = meta.format === "jpeg" ? "image/jpeg" : meta.format === "png" ? "image/png" : null;
    if (!type || declaredMime !== type) {
      return { fatal: "Image content must be a valid JPG or PNG matching its file type", flags: ["UNSUPPORTED_FORMAT"], type: type };
    }

    const swapsDimensions = [5, 6, 7, 8].includes(meta.orientation);
    const width = swapsDimensions ? meta.height : meta.width;
    const height = swapsDimensions ? meta.width : meta.height;
    if (!width || !height) return { fatal: "Image dimensions could not be read", flags: ["UNREADABLE_DIMENSIONS"], type: type };

    const shortSide = Math.min(width, height);
    const longSide = Math.max(width, height);
    const flags = [];
    if (shortSide < MIN_SIDE) flags.push("RESOLUTION_TOO_LOW");
    if (longSide > MAX_SIDE) flags.push("RESOLUTION_TOO_HIGH");
    if (longSide / shortSide > MAX_ASPECT) flags.push("ASPECT_RATIO_INVALID");
    if (flags.length) {
      return { fatal: "Image dimensions are unsuitable for oral screening", flags: flags, type: type, width: width, height: height };
    }

    const decoded = await image.rotate().resize(SAMPLE_SIDE, SAMPLE_SIDE, { fit: "fill" }).removeAlpha()
      .raw().toBuffer({ resolveWithObject: true });
    const pixels = decoded.data;
    const gray = new Float32Array(SAMPLE_SIDE * SAMPLE_SIDE);
    let brightnessSum = 0;
    let glareCount = 0;
    for (let i = 0, p = 0; i < pixels.length; i += decoded.info.channels, p++) {
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      const value = 0.299 * red + 0.587 * green + 0.114 * blue;
      gray[p] = value;
      brightnessSum += value;
      const high = Math.max(red, green, blue);
      const low = Math.min(red, green, blue);
      if (value > 245 && high > 0 && (high - low) / high < 0.15) glareCount++;
    }

    let sum = 0, sumSquared = 0, count = 0;
    for (let y = 1; y < SAMPLE_SIDE - 1; y++) {
      for (let x = 1; x < SAMPLE_SIDE - 1; x++) {
        const i = y * SAMPLE_SIDE + x;
        const laplacian = gray[i - SAMPLE_SIDE] + gray[i + SAMPLE_SIDE] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
        sum += laplacian;
        sumSquared += laplacian * laplacian;
        count++;
      }
    }
    const mean = sum / count;
    const sharpness = sumSquared / count - mean * mean;
    const brightness = brightnessSum / gray.length;
    const glarePct = glareCount / gray.length * 100;
    if (sharpness < 60) flags.push("BLURRED");
    if (brightness < 50) flags.push("TOO_DARK");
    if (brightness > 225) flags.push("OVEREXPOSED");
    if (glarePct > 8) flags.push("GLARE");
    if (meta.orientation && meta.orientation !== 1) flags.push("ORIENTATION_ROTATED");

    return {
      type: type,
      width: width,
      height: height,
      orientation: meta.orientation || 1,
      flags: flags,
      metrics: { sharpness: Math.round(sharpness), brightness: Math.round(brightness), glare_pct: Math.round(glarePct * 10) / 10 },
      status: flags.some(function (flag) { return ["BLURRED", "TOO_DARK", "OVEREXPOSED", "GLARE"].includes(flag); }) ? "POOR" : "ACCEPTABLE",
      fatal: null,
    };
  } catch (error) {
    return { fatal: "Image is corrupted or cannot be decoded", flags: ["UNREADABLE"], type: null };
  }
}

module.exports = { inspectImage: inspectImage, MIN_SIDE: MIN_SIDE };
