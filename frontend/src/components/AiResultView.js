import { useEffect, useState } from "react";
import StatusBadge from "./StatusBadge";
import Icon from "./Icon";
import { useLang } from "../translations/LanguageContext";
import { formatDateTime } from "../services/labels";
import { signedUrl } from "../services/files";
import "./AiResultView.css";

const OUTCOME_STYLES = {
  SUSPICIOUS_FOR_REVIEW: { tone: "red", icon: "alert", chip: "reviewRequired" },
  NO_SUSPICIOUS_FINDING: { tone: "green", icon: "checkCircle", chip: "routine" },
  INDETERMINATE: { tone: "amber", icon: "help", chip: "reviewRequired" },
  IMAGE_INSUFFICIENT: { tone: "amber", icon: "camera" },
  FAILED: { tone: "grey", icon: "info" },
};

function OutcomeBanner(props) {
  const { t, tv } = useLang();
  const style = OUTCOME_STYLES[props.outcome] || { tone: "blue", icon: "info" };
  return (
    <div className={"ai-banner ai-banner-" + style.tone} role="status">
      <span className="ai-banner-icon"><Icon name={style.icon} size={22} /></span>
      <div className="ai-banner-body">
        <span className="ai-banner-label">{t("aiout.label")}</span>
        <strong className="ai-banner-title">{tv("aioutTitle", props.outcome)}</strong>
        <p className="ai-banner-next">{tv("aioutNext", props.outcome)}</p>
      </div>
      {style.chip && <span className="ai-banner-chip">{t("aiout." + style.chip)}</span>}
    </div>
  );
}

// Fixed English failure messages written by the server (services/oralApiService.js)
function failureKey(message) {
  if (!message) return null;
  if (message === "AI API timed out") return { key: "ins.aiErrTimeout" };
  if (message === "AI API unreachable") return { key: "ins.aiErrUnreachable" };
  if (/^AI API is not configured/.test(message)) return { key: "ins.aiErrNotConfigured" };
  if (/^AI API returned an invalid response/.test(message)) return { key: "ins.aiErrInvalid" };
  const m = /^AI API returned HTTP (\d+)/.exec(message);
  if (m) return { key: "ins.aiErrHttp", vars: { status: m[1] } };
  return null;
}

// Box formats accepted by the server: [x,y,w,h] or { bbox | box: [x,y,w,h] } or { x, y, width|w, height|h }
function boxRect(b) {
  const c = Array.isArray(b) ? b : b && (b.bbox || b.box || [b.x, b.y, b.width || b.w, b.height || b.h]);
  return Array.isArray(c) && c.length === 4 && c.every(function (v) { return typeof v === "number" && isFinite(v); }) ? c : null;
}

// Draws model-reported boxes over the photo. Boxes are pixels of the original image, or fractions (0..1) when every value is <= 1.
function LocalizationOverlay(props) {
  const { t } = useLang();
  const [src, setSrc] = useState(null);
  const [size, setSize] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(function () {
    let alive = true;
    setSrc(null); setSize(null); setFailed(false);
    signedUrl("image:" + props.imageId).then(function (u) { if (alive) setSrc(u); }).catch(function () { if (alive) setFailed(true); });
    return function () { alive = false; };
  }, [props.imageId]);
  const unit = props.rects.every(function (r) { return r.every(function (v) { return v >= 0 && v <= 1; }); });
  if (failed) return <p className="muted">{t("ins.aiLocNoImage")}</p>;
  if (!src) return <span className="secure-image-loading ai-loc-loading" aria-busy="true"></span>;
  return (
    <div className="ai-loc-frame">
      <img src={src} alt={t("ai.oralPhoto")} onLoad={function (e) { setSize({ w: e.target.naturalWidth, h: e.target.naturalHeight }); }} />
      {size && (
        <svg className="ai-loc-svg" viewBox={unit ? "0 0 1 1" : "0 0 " + size.w + " " + size.h} preserveAspectRatio="none" aria-hidden="true">
          {props.rects.map(function (r, i) {
            return <rect key={i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} className="ai-loc-box" vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
      )}
    </div>
  );
}

// One AI analysis, shown through the server-normalized advisory output.
function AiResultView(props) {
  const { t, tv } = useLang();
  const a = props.analysis;
  const so = a.structured_output && typeof a.structured_output === "object" ? a.structured_output : {};
  const outcome = a.outcome || so.outcome || null;
  const provider = a.provider || so.provider;
  const modelVersion = a.model_version || so.model_version;
  const provenance = a.model_provenance || so.model_provenance;
  const quality = a.image_quality || so.image_quality;
  const disclaimerText = so.disclaimer || "AI output is advisory only and does not confirm or rule out cancer. A qualified clinician must review the image and findings.";
  const disclaimer = disclaimerText.includes("NOT FOR CLINICAL USE") ? disclaimerText : disclaimerText + " NOT FOR CLINICAL USE.";
  const localization = a.localization || so.localization || null;
  const rects = localization && Array.isArray(localization.boxes) ? localization.boxes.map(boxRect).filter(Boolean) : [];
  const skipFlags = so.flags && Array.isArray(so.flags.flags) ? so.flags.flags : [];
  const failure = failureKey(a.error_message);
  const failureText = failure ? t(failure.key, failure.vars) : a.error_message || t("ai.failed");

  const notSent = a.status === "SKIPPED";
  function value(v) {
    if (v !== null && v !== undefined && v !== "") return String(v);
    return <span className="muted">{t(notSent ? "co.notSentToAi" : "ins.aiNotReported")}</span>;
  }

  return (
    <div className="ai-result">
      {outcome
        ? <OutcomeBanner outcome={outcome} />
        : <div className="ai-result-head"><StatusBadge value={a.status} /></div>}

      <dl className="ai-meta">
        <div><dt>{t("ins.aiProvider")}</dt><dd>{value(provider)}</dd></div>
        <div><dt>{t("ins.aiModel")}</dt><dd>{value(modelVersion)}</dd></div>
        <div><dt>{t("ins.aiProvenance")}</dt><dd>{value(provenance)}</dd></div>
        <div><dt>{t("ins.aiAnalysedAt")}</dt><dd>{formatDateTime(so.analysed_at || a.created_at)}</dd></div>
        <div><dt>{t("ins.aiImageQuality")}</dt><dd>{quality ? tv("st", quality) : value(null)}</dd></div>
        <div><dt>{t("ins.aiAttempts")}</dt><dd>{value(a.attempts)}</dd></div>
        {a.oral_view && <div><dt>{t("oralView")}</dt><dd>{t(a.oral_view)}</dd></div>}
        {a.body_site && <div><dt>{t("ins.aiBodySite")}</dt><dd>{tv("site", a.body_site)}</dd></div>}
        {typeof so.score === "number" && <div><dt>{t("ins.aiScore")}</dt><dd>{so.score}</dd></div>}
      </dl>

      {a.status !== "FAILED" && <p className="ai-disclaimer"><Icon name="info" size={14} /> {disclaimer}</p>}

      {a.status === "SKIPPED" && (
        <div className="ai-reason ai-reason-skip">
          <p>{t("ins.aiSkipped")}</p>
          {skipFlags.length > 0 && <p>{t("ins.aiSkipFlags", { flags: skipFlags.map(function (f) { return tv("qflag", f); }).join(", ") })}</p>}
        </div>
      )}
      {a.status === "FAILED" && <p className="ai-reason ai-reason-fail">{t("ai.failedPreserved", { reason: failureText })}</p>}

      {a.status === "SUCCESS" && (
        <div className="ai-loc">
          {rects.length === 0 && <p className="muted"><Icon name="info" size={14} /> {t("ins.aiLocNone")}</p>}
          {rects.length > 0 && <p className="muted">{t("ins.aiLocBoxes", { n: rects.length })}</p>}
          {rects.length > 0 && (a.image_id ? <LocalizationOverlay imageId={a.image_id} rects={rects} /> : <p className="muted">{t("ins.aiLocNoImage")}</p>)}
          {localization && localization.heatmap && <p className="muted">{t("ins.aiHeatmap")}</p>}
        </div>
      )}

    </div>
  );
}
export default AiResultView;
