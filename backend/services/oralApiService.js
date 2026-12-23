// Calls the configured external oral-image AI API and normalises its reply.
// The raw response is always stored unchanged; the normalised "structured_output" only maps what the API reported.
// Outcomes never state a diagnosis: IMAGE_INSUFFICIENT | SUSPICIOUS_FOR_REVIEW | NO_SUSPICIOUS_FINDING | INDETERMINATE.
const fs = require("fs");

function hasKey() {
  const key = (process.env.ORAL_API_KEY || "").trim();
  return !!key && key !== "your_actual_api_key";
}

function endpoint() {
  try {
    const url = new URL(process.env.ORAL_API_URL || "");
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch (err) {
    return null;
  }
}

function isConfigured() {
  const mode = process.env.ORAL_API_MODE || "multipart";
  const field = process.env.ORAL_API_IMAGE_FIELD || "file";
  const header = process.env.ORAL_API_KEY_HEADER || "x-api-key";
  return !!endpoint() && ["multipart", "base64"].includes(mode) && !!field.trim() &&
    (!hasKey() || /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(header)) &&
    (hasKey() || process.env.ORAL_API_KEY_REQUIRED !== "true");
}

async function checkConnectivity() {
  if (!isConfigured()) return { configured: false, reachable: false, status: null, error: "not_configured" };
  try {
    const apiUrl = endpoint();
    const explicitHealthUrl = process.env.ORAL_API_HEALTH_URL;
    let probeUrl = apiUrl;
    let method = "HEAD";
    if (explicitHealthUrl) {
      try {
        probeUrl = new URL(explicitHealthUrl);
        if (!["http:", "https:"].includes(probeUrl.protocol)) throw new Error("invalid protocol");
        method = "GET";
      } catch (err) {
        return { configured: true, reachable: false, status: null, error: "invalid_health_url" };
      }
    } else if (/\/api\/analyze-oral-image\/?$/.test(apiUrl.pathname)) {
      probeUrl.pathname = apiUrl.pathname.replace(/\/api\/analyze-oral-image\/?$/, "/health");
      probeUrl.search = "";
      probeUrl.hash = "";
      method = "GET";
    }
    const headers = {};
    if (hasKey()) headers[process.env.ORAL_API_KEY_HEADER || "x-api-key"] =
      (process.env.ORAL_API_KEY_PREFIX || "") + process.env.ORAL_API_KEY;
    const response = await fetch(probeUrl.toString(), {
      method: method,
      headers: headers,
      signal: AbortSignal.timeout(Math.min(Number(process.env.ORAL_API_TIMEOUT_MS || 30000), 5000)),
    });
    return {
      configured: true,
      reachable: response.status < 500,
      status: response.status,
      error: response.status >= 500 ? "http_server_error" : null,
    };
  } catch (err) {
    const code = err.cause && err.cause.code;
    return {
      configured: true,
      reachable: false,
      status: null,
      error: err.name === "TimeoutError" || err.name === "AbortError" ? "timeout" : code || "network_error",
    };
  }
}

function pick(obj, keys) {
  for (const k of keys) if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  return null;
}

// Some APIs (e.g. aipipe: { status, model, result: { classification, confidence, ... } }) nest the prediction under "result"
function flatten(data) {
  if (!data || !data.result || typeof data.result !== "object" || Array.isArray(data.result)) return data;
  const flat = Object.assign({}, data, data.result);
  if (flat.result === data.result) delete flat.result;
  return flat;
}

const LABEL_KEYS = ["outcome", "result", "prediction", "label", "class", "classification", "finding"];

function asList(v) {
  if (v === null || v === undefined || v === "") return [];
  return (Array.isArray(v) ? v : [v]).map(function (x) { return String(x).slice(0, 500); }).slice(0, 20);
}

// Maps the API's label to one of the allowed outcome states (case-insensitive keyword match)
function mapOutcome(raw) {
  const data = flatten(raw);
  if (typeof data.suspicious === "boolean") return data.suspicious ? "SUSPICIOUS_FOR_REVIEW" : "NO_SUSPICIOUS_FINDING";
  const label = String(pick(data, LABEL_KEYS) || "").toLowerCase();
  if (!label) return "INDETERMINATE";
  if (/insufficient|ungradable|poor[_ -]?quality|unusable|retake/.test(label)) return "IMAGE_INSUFFICIENT";
  if (/no[_ -]?suspicious|(?<!ab)normal|negative|benign|healthy|no[_ -]?lesion/.test(label)) return "NO_SUSPICIOUS_FINDING";
  if (/suspicious|abnormal|positive|lesion|opmd|leukoplakia|erythroplakia|malignan|cancer|referral/.test(label)) return "SUSPICIOUS_FOR_REVIEW";
  return "INDETERMINATE";
}

// Localisation is only kept if the API returned real coordinates or a heatmap
function extractLocalization(data) {
  const boxes = pick(data, ["bounding_boxes", "boxes", "bboxes", "detections"]);
  const validBoxes = Array.isArray(boxes) ? boxes.filter(function (b) {
    const c = Array.isArray(b) ? b : b && (b.bbox || b.box || [b.x, b.y, b.width || b.w, b.height || b.h]);
    return Array.isArray(c) && c.length === 4 && c.every(function (v) { return typeof v === "number" && isFinite(v); });
  }) : [];
  const heatmap = pick(data, ["heatmap", "heatmap_url", "saliency_map"]);
  if (!validBoxes.length && !heatmap) return null;
  return { boxes: validBoxes.length ? validBoxes : null, heatmap: heatmap || null };
}

function normalise(raw, imageQuality) {
  const data = flatten(raw);
  const score = pick(data, ["confidence", "probability", "score"]);
  const modelQuality = pick(data, ["image_quality", "quality"]);
  const modelSaysPoor = /poor|bad|insufficient|unusable/i.test(String(modelQuality || ""));
  const providerDisclaimer = pick(data, ["disclaimer"]);
  // The model's own verdict decides; poor quality only matters when the model could not classify the image
  let outcome = mapOutcome(data);
  if (outcome === "INDETERMINATE" && modelSaysPoor) outcome = "IMAGE_INSUFFICIENT";
  return {
    outcome: outcome,
    label_reported: pick(data, LABEL_KEYS),
    score: typeof score === "number" && isFinite(score) ? score : null,
    provider: String(pick(data, ["provider", "model_provider", "vendor"]) || process.env.ORAL_API_PROVIDER || "").slice(0, 120) || null,
    model_version: String(pick(data, ["model_version", "version", "model"]) || process.env.ORAL_API_MODEL_VERSION || "").slice(0, 80) || null,
    model_provenance: pick(data, ["model_provenance", "provenance", "training_data"]) || process.env.ORAL_API_MODEL_PROVENANCE || null,
    is_demonstration: process.env.ORAL_API_IS_DEMO === "true" || data.demo === true || data.is_demo === true,
    image_quality: imageQuality,
    model_image_quality: modelQuality ? String(modelQuality).slice(0, 40) : null,
    observations: asList(pick(data, ["observations", "findings"])),
    abnormalities: asList(pick(data, ["abnormalities", "lesions"])),
    recommendation: pick(data, ["recommendation", "advice"]) ? String(pick(data, ["recommendation", "advice"])).slice(0, 1000) : null,
    localization: extractLocalization(data),
    disclaimer: (providerDisclaimer ? String(providerDisclaimer).slice(0, 1000) + " " : "") +
      "AI output is advisory only and does not confirm or rule out cancer. A qualified clinician must review the image and findings." +
      (process.env.ORAL_API_IS_DEMO === "true" || data.demo === true || data.is_demo === true
        ? " DEMO AI – NOT FOR CLINICAL USE."
        : " NOT FOR CLINICAL USE."),
    analysed_at: new Date().toISOString(),
  };
}

async function callOnce(filePath, mimeType, fileName) {
  const field = process.env.ORAL_API_IMAGE_FIELD || "file";
  const headers = {};
  if (hasKey()) headers[process.env.ORAL_API_KEY_HEADER || "x-api-key"] = (process.env.ORAL_API_KEY_PREFIX || "") + process.env.ORAL_API_KEY;
  try {
    const fileBuffer = fs.readFileSync(filePath);
    let body;
    if ((process.env.ORAL_API_MODE || "multipart") === "base64") {
      headers["Content-Type"] = "application/json";
      const json = {};
      json[field] = fileBuffer.toString("base64");
      body = JSON.stringify(json);
    } else {
      body = new FormData();
      body.append(field, new Blob([fileBuffer], { type: mimeType }), fileName);
    }
    const response = await fetch(process.env.ORAL_API_URL, { method: "POST", headers: headers, body: body, signal: AbortSignal.timeout(Number(process.env.ORAL_API_TIMEOUT_MS || 30000)) });
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "authentication failed" :
        response.status === 404 ? "endpoint not found" :
        response.status === 413 ? "image exceeds provider size limit" :
        response.status === 429 ? "rate limited" : response.status >= 500 ? "provider error" : "request rejected";
      return { ok: false, retryable: response.status >= 500 || response.status === 429, httpStatus: response.status, data: data,
        error: "AI API returned HTTP " + response.status + " (" + reason + ")" };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, retryable: false, httpStatus: response.status, data: { raw_text: text.slice(0, 2000) }, error: "AI API returned an invalid response (expected a JSON object)" };
    }
    return { ok: true, httpStatus: response.status, data: data, error: null };
  } catch (err) {
    const timeout = err.name === "TimeoutError" || err.name === "AbortError";
    const code = err.cause && err.cause.code;
    if (err.code === "ENOENT" || err.code === "EACCES" || err.code === "EISDIR") {
      return { ok: false, retryable: false, httpStatus: null, data: null, error: "AI image file could not be read" };
    }
    const error = timeout ? "AI API timed out" :
      code === "ENOTFOUND" || code === "EAI_AGAIN" ? "AI API DNS lookup failed; check the configured host or tunnel" :
      code === "ECONNREFUSED" ? "AI API connection refused" :
      code === "ECONNRESET" ? "AI API connection reset" : "AI API unreachable";
    return { ok: false, retryable: true, httpStatus: null, data: null, error: error };
  }
}

// Retries only network errors, timeouts, HTTP 429 and 5xx (never 4xx or invalid responses)
async function analyzeImage(filePath, mimeType, fileName, imageQuality) {
  if (imageQuality === "POOR") {
    return {
      ok: false,
      skipped: true,
      attempts: 0,
      httpStatus: null,
      data: null,
      error: "Image quality is marked POOR; the AI request was not sent",
      structured: {
        outcome: "IMAGE_INSUFFICIENT",
        provider: null,
        model_version: null,
        model_provenance: null,
        is_demonstration: false,
        image_quality: imageQuality,
          disclaimer: "AI output is advisory only and does not confirm or rule out cancer. A qualified clinician must review the image and findings." +
            (process.env.ORAL_API_IS_DEMO === "true" ? " DEMO AI – NOT FOR CLINICAL USE." : " NOT FOR CLINICAL USE."),
      },
    };
  }
  if (!isConfigured()) {
    return { ok: false, attempts: 0, httpStatus: null, data: null, error: "AI API is not configured. Set ORAL_API_URL (and ORAL_API_KEY if the API needs one) in backend .env", structured: null };
  }
  const maxAttempts = 1 + Math.max(0, Number(process.env.ORAL_API_MAX_RETRIES || 2));
  let result, attempts = 0;
  while (attempts < maxAttempts) {
    attempts++;
    result = await callOnce(filePath, mimeType, fileName);
    if (result.ok || !result.retryable) break;
    if (attempts < maxAttempts) await new Promise(function (r) { setTimeout(r, 500 * Math.pow(2, attempts - 1)); });
  }
  result.attempts = attempts;
  result.structured = result.ok ? normalise(result.data, imageQuality) : null;
  return result;
}

module.exports = { analyzeImage, isConfigured, checkConnectivity, normalise, mapOutcome };
