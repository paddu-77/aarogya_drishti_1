import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import SecureImage from "../components/SecureImage";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import AiResultView from "../components/AiResultView";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import ReferralForm from "../components/ReferralForm";
import { formatDate, formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./CaseReviewPage.css";

const DECISIONS = [
  { value: "AGREE_WITH_AI", needsAi: true },
  { value: "DISAGREE_WITH_AI", needsAi: true },
  { value: "NO_AI_REVIEWED" },
  { value: "APPROVE" },
  { value: "REJECT" },
  { value: "RECAPTURE" },
  { value: "REQUEST_ADDITIONAL_IMAGES" },
  { value: "DEFER" },
];

// Annotation x/y are fractions of the photo (0..1); larger values are treated as pixels of the original image
function annotationPoint(img) {
  const a = img.annotation;
  if (!a || typeof a.x !== "number" || typeof a.y !== "number") return null;
  const w = img.width || 1, h = img.height || 1;
  return { x: a.x <= 1 ? a.x * w : a.x, y: a.y <= 1 ? a.y * h : a.y, w: w, h: h, note: a.note ? String(a.note) : "" };
}

// Health worker's annotation drawn over the photo. "slice" matches object-fit: cover, "meet" matches contain.
function AnnotationMarker(props) {
  const { t } = useLang();
  const p = annotationPoint(props.image);
  if (!p) return null;
  const label = t("ins.caseMarker", { note: p.note || "-" });
  return (
    <svg className="annot-svg" viewBox={"0 0 " + p.w + " " + p.h} preserveAspectRatio={"xMidYMid " + (props.fit === "contain" ? "meet" : "slice")} role="img" aria-label={label}>
      <circle className="annot-ring" cx={p.x} cy={p.y} r={Math.min(p.w, p.h) * 0.06} vectorEffect="non-scaling-stroke"><title>{label}</title></circle>
      <circle className="annot-dot" cx={p.x} cy={p.y} r={Math.min(p.w, p.h) * 0.015}><title>{label}</title></circle>
    </svg>
  );
}

// ai_analyses arrive newest first; keep that order inside each photo's group
function groupAnalyses(analyses, images) {
  const groups = images.map(function (img) { return { image: img, items: [] }; });
  const byId = {};
  groups.forEach(function (g) { byId[g.image.id] = g; });
  const orphans = { image: null, items: [] };
  analyses.forEach(function (a) { (byId[a.image_id] || orphans).items.push(a); });
  return groups.concat(orphans.items.length ? [orphans] : []);
}

function CaseReviewPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [bigImage, setBigImage] = useState(null);
  const [showReferral, setShowReferral] = useState(false);
  const [form, setForm] = useState({ decision: "", decision_reason: "", clinical_impression: "", observations: "", notes: "", is_urgent: false, signed_name: "",
    retake_original_image_id: "", retake_reason: "OTHER", retake_other_reason: "", retake_instructions: "" });
  const [imageReviewRequest, setImageReviewRequest] = useState(null);
  const [imageReviewForm, setImageReviewForm] = useState({ reason: "BLURRED", other_reason: "", patient_instructions: "" });
  const [saving, setSaving] = useState(false);
  const isMO = user.role === "MEDICAL_OFFICER";

  function load() {
    api.get("/screenings/" + id).then(function (r) { setData(r.data); }).catch(function (e) { setError(e); });
  }
  useEffect(load, [id]);

  function change(e) {
    const value = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm(Object.assign({}, form, { [e.target.name]: value }));
  }

  async function submitReview(e) {
    e.preventDefault();
    if (!form.decision) { setError("case.errDecision"); return; }
    if (!form.decision_reason.trim()) { setError("case.errReason"); return; }
    if (!form.signed_name.trim()) { setError("case.errSignature"); return; }
    const originalImages = data.images.filter(function (image) { return !image.replacement_request_id; });
    if (form.decision === "RECAPTURE" && originalImages.length > 0 &&
        (!form.retake_instructions.trim() || (form.retake_reason === "OTHER" && !form.retake_other_reason.trim()))) {
      setError("imgReplace.requestFieldsRequired");
      return;
    }
    setSaving(true); setError(null);
    const body = Object.assign({}, form);
    if (form.decision === "RECAPTURE" && originalImages.length > 0) {
      body.image_request = {
        original_image_id: form.retake_original_image_id || originalImages[0].id,
        reason: form.retake_reason,
        other_reason: form.retake_other_reason,
        patient_instructions: form.retake_instructions,
      };
    }
    try { await api.post("/screenings/" + id + "/review", body); setMessage({ key: "case.reviewSaved" }); setForm(Object.assign({}, form, { decision: "", signed_name: "" })); load(); }
    catch (err) { setError(err); }
    setSaving(false);
  }
  async function acceptImageReplacement(request) {
    setError(null);
    try {
      await api.post("/screenings/" + id + "/image-replacements/" + request.id + "/accept", {});
      setMessage({ key: "imgReplace.accepted" });
      load();
    } catch (err) { setError(err); }
  }
  async function saveAnotherImageRequest(event) {
    event.preventDefault();
    if (!imageReviewRequest) return;
    setError(null);
    try {
      await api.post("/screenings/" + id + "/image-replacements/" + imageReviewRequest.id + "/request-another", imageReviewForm);
      setImageReviewRequest(null);
      setMessage({ key: "imgReplace.anotherRequested" });
      load();
    } catch (err) { setError(err); }
  }
  async function releaseAi(analysis) {
    const reason = window.prompt(t("resultReleaseReason"));
    if (!reason || !reason.trim()) return;
    setError(null);
    try {
      await api.post("/screenings/" + id + "/ai-analyses/" + analysis.id + "/release-to-patient", { reason: reason.trim() });
      setMessage({ key: "patientReleased" });
      load();
    } catch (err) { setError(err); }
  }

  const errorText = !error ? "" : typeof error === "string" ? t(error) : errorMessage(error, t);
  if (error && !data) return <div className="card error-text">{errorText}</div>;
  if (!data) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
  const s = data.screening, p = data.patient;
  const hasAi = data.ai_analyses.some(function (a) { return a.status === "SUCCESS"; });
  const originalImages = data.images.filter(function (image) { return !image.replacement_request_id; });

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("case.title", { id: s.id })}</h1><p><Link to={"/patients/" + p.id}>{p.full_name}</Link> · {p.patient_code} · {formatDateTime(s.screening_date)} · <StatusBadge value={s.status} /></p></div>
        {isMO && <button className="btn btn-primary" onClick={function () { setShowReferral(true); }}><Icon name="referral" size={16} />{t("case.createReferral")}</button>}
      </div>
      {message && <p className="success-text">{t(message.key, message.vars)}</p>}

      <div className="case-grid">
        <div className="case-left">
          <div className="card">
            <h3>{t("case.patientInfo")}</h3>
            <div className="info-list">
              <div><span>{t("age")}</span><strong>{p.age || "-"}</strong></div>
              <div><span>{t("gender")}</span><strong>{tv("gender", p.gender)}</strong></div>
              <div><span>{t("mobile")}</span><strong>{p.mobile}</strong></div>
              <div><span>{t("village")}</span><strong>{p.village}</strong></div>
              <div><span>{t("phc")}</span><strong>{p.phc || "-"}</strong></div>
              <div><span>{t("medicalHistory")}</span><strong>{p.medical_history || "-"}</strong></div>
            </div>
          </div>
          <div className="card">
            <h3>{t("step2")}</h3>
            {data.habits.length === 0 ? <p className="muted">{t("rep.noneReported")}</p> : (
              <ul className="plain-list">{data.habits.map(function (h) { return <li key={h.id}><strong>{t(h.habit)}</strong> {h.duration_years ? "· " + t("rep.years", { n: Number(h.duration_years) }) : ""} {h.frequency ? "· " + tv("freq", h.frequency) : ""} {h.notes ? "· " + h.notes : ""}</li>; })}</ul>
            )}
            {s.notes && <p className="muted">{t("notes")}: {s.notes}</p>}
            <h3>{t("step3")}</h3>
            {data.symptoms.length === 0 ? <p className="muted">{t("rep.noneReported")}</p> : (
              <ul className="plain-list">{data.symptoms.map(function (x) { return <li key={x.id}><strong>{t(x.symptom)}</strong> {x.duration_weeks ? "· " + t("rep.weeks", { n: x.duration_weeks }) : ""} {x.notes ? "· " + x.notes : ""}</li>; })}</ul>
            )}
          </div>
          <div className="card">
            <h3>{t("previousScreening")}</h3>
            {data.previous_screenings.length === 0 ? <p className="muted">{t("case.firstScreening")}</p> :
              data.previous_screenings.map(function (x) { return <Link key={x.id} className="prev-link" to={"/cases/" + x.id}>#{x.id} · {formatDate(x.screening_date)} <StatusBadge value={x.status} /></Link>; })}
            {data.patient && data.patient.previous_screening_history && <p className="muted">{data.patient.previous_screening_history}</p>}
            {data.patient && data.patient.previous_referral_history && <p><strong>{t("co.previousReferral")}:</strong> {data.patient.previous_referral_history}</p>}
          </div>
        </div>

        <div className="case-right">
          <div className="card">
            <h3>{t("rep.photos")}</h3>
            <div className="case-photos">
              {data.images.map(function (img) {
                const flags = img.quality_flags && Array.isArray(img.quality_flags.flags) ? img.quality_flags.flags : [];
                return (
                  <div key={img.id} className="case-photo">
                    <button type="button" className="case-photo-thumb" onClick={function () { setBigImage(img); }} aria-label={t(img.oral_view) + " · " + t("ins.casePhotoN", { id: img.id })}>
                      <SecureImage resource={"image:" + img.id} alt={t(img.oral_view)} />
                      <AnnotationMarker image={img} fit="cover" />
                    </button>
                    <strong>{t(img.oral_view)}</strong>
                    <span className="case-photo-site">{img.body_site ? tv("site", img.body_site) : t("ins.caseNoSite")}</span>
                    <span><StatusBadge value={img.quality_status} /></span>
                    {flags.length > 0 && <div className="chips">{flags.map(function (f) { return <span key={f} className="chip chip-warn">{tv("qflag", f)}</span>; })}</div>}
                    {img.sha256 && <code className="case-checksum" title={t("ins.caseChecksumTitle")}>{t("ins.caseChecksum", { hash: img.sha256.slice(0, 12) })}</code>}
                  </div>
                );
              })}
              {data.images.length === 0 && <p className="muted">{t("rep.noPhotos")}</p>}
            </div>
            {data.image_replacement_requests && data.image_replacement_requests.length > 0 && (
              <section className="image-replacement-section">
                <h3>{t("imgReplace.specialistTitle")}</h3>
                {data.image_replacement_requests.map(function (request) {
                  return (
                    <article className="image-replacement-request" key={request.id}>
                      <strong>{t("imgReplace.status." + request.status)}</strong>
                      <p>{t("imgReplace.requestingDoctor")}: {request.requesting_doctor_name} · {formatDateTime(request.created_at)}</p>
                      <p>{t("imgReplace.requestReason")}: {request.reason === "OTHER" ? request.other_reason : t("imgReplace.reason." + request.reason)}</p>
                      <p>{request.patient_instructions}</p>
                      {request.status === "REPLACEMENT_SUBMITTED" && <div className="alert alert-info">{t("imgReplace.teamNotice")}</div>}
                      {request.replacement_image_id && <SecureImage resource={"image:" + request.replacement_image_id} alt={t("imgReplace.latestReplacement")} />}
                      {isMO && request.status === "REPLACEMENT_SUBMITTED" && (
                        <div className="row-actions">
                          <button type="button" className="btn btn-primary btn-sm" onClick={function () { acceptImageReplacement(request); }}>
                            <Icon name="check" size={15} />{t("imgReplace.acceptReplacement")}
                          </button>
                          <button type="button" className="btn btn-outline btn-sm" onClick={function () {
                            setImageReviewRequest(request);
                            setImageReviewForm({ reason: "BLURRED", other_reason: "", patient_instructions: "" });
                          }}>{t("imgReplace.requestAnother")}</button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>
            )}
          </div>
          <section className="card case-ai-section" aria-labelledby="case-ai-title">
            <div className="case-section-head">
              <h3 id="case-ai-title"><Icon name="target" size={18} />{t("case.aiAdvisory")}</h3>
            </div>
            {data.ai_analyses.length === 0 && <p className="muted">{t("case.noAi")}</p>}
            {data.ai_analyses.length > 0 && groupAnalyses(data.ai_analyses, data.images).map(function (g) {
              const latest = g.items[0], earlier = g.items.slice(1);
              return (
                <div key={g.image ? g.image.id : "none"} className="case-ai-group">
                  <h4>{g.image
                    ? <>{t(g.image.oral_view)} · {g.image.body_site ? tv("site", g.image.body_site) : t("ins.caseNoSite")} <span className="muted">{t("ins.casePhotoN", { id: g.image.id })}</span></>
                    : t("ins.caseNoImageAi")}</h4>
                  {!latest && <p className="muted">{t("ins.caseNoAiForPhoto")}</p>}
                  {latest && <p className="case-ai-label">{t("ins.caseLatest")}</p>}
                  {latest && <AiResultView analysis={latest} />}
                  {latest && ["MEDICAL_OFFICER", "SPECIALIST"].includes(user.role) && latest.status === "SUCCESS" && (
                    latest.patient_released_at
                      ? <p className="muted">{t("resultStatus")}: {tv("st", latest.patient_release_status)}</p>
                      : latest.patient_release_status === "APPROVED" && <button type="button" className="btn btn-outline btn-sm" onClick={function () { releaseAi(latest); }}>{t("releaseToPatient")}</button>
                  )}
                  {earlier.length > 0 && (
                    <details className="case-ai-history">
                      <summary>{t("ins.caseEarlier", { n: earlier.length })}</summary>
                      {earlier.map(function (a) { return <AiResultView key={a.id} analysis={a} />; })}
                    </details>
                  )}
                </div>
              );
            })}
          </section>
          <section className="case-mo-section" aria-labelledby="case-mo-title">
            <div className="case-section-head case-mo-head">
              <h2 id="case-mo-title"><Icon name="stethoscope" size={20} />{t("ins.caseMoDecision")}</h2>
              <p className="muted">{t("ins.caseMoDecisionHint")}</p>
            </div>
            <div className="card">
              <h3>{t("case.moReviews")}</h3>
              {data.reviews.length === 0 && <p className="muted">{t("case.notReviewed")}</p>}
              {data.reviews.map(function (r) {
                return (
                  <div key={r.id} className="review-item">
                    <div><StatusBadge value={r.decision} label={tv("decision", r.decision)} /> {r.is_urgent && <StatusBadge value="URGENT" />} <span className="muted">{formatDateTime(r.created_at)}</span></div>
                    {r.clinical_impression && <p><strong>{t("rep.impression")}:</strong> {r.clinical_impression}</p>}
                    {r.observations && <p><strong>{t("rep.observations")}:</strong> {r.observations}</p>}
                    {r.decision_reason && <p><strong>{t("case.decisionReason")}:</strong> {r.decision_reason}</p>}
                    {r.notes && <p><strong>{t("notes")}:</strong> {r.notes}</p>}
                    <small>{t("case.signed")}: {r.signed_name} ({r.officer_name})</small>
                  </div>
                );
              })}
              {data.referrals.length > 0 && <p>{t("referrals")}: {data.referrals.map(function (r) { return <Link key={r.id} to={"/referrals/" + r.id}>#{r.id} {r.hospital_name} </Link>; })}</p>}
            </div>

            {isMO && (
              <form className="card review-form" onSubmit={submitReview}>
                <h3>{t("case.signTitle")}</h3>
                <p className="muted">{t("case.independent")}</p>
                <div className="decision-list">
                  {DECISIONS.map(function (d) {
                    const disabled = d.needsAi && !hasAi;
                    return (
                      <label key={d.value} className={"decision" + (form.decision === d.value ? " chosen" : "") + (disabled ? " disabled" : "")}>
                        <input type="radio" name="decision" value={d.value} disabled={disabled} checked={form.decision === d.value} onChange={change} /> {t("decision." + d.value)}
                      </label>
                    );
                  })}
                </div>
                <label className="field">{t("case.decisionReason")} *<textarea name="decision_reason" rows="2" value={form.decision_reason} onChange={change} required /></label>
                {form.decision === "RECAPTURE" && originalImages.length > 0 && (
                  <div className="photo-recapture-fields">
                    <label className="field">{t("imgReplace.selectOriginal")} *
                      <select name="retake_original_image_id" value={form.retake_original_image_id || String(originalImages[0].id)} onChange={change} required>
                        {originalImages.map(function (image) {
                          return <option key={image.id} value={image.id}>{t(image.oral_view)} · #{image.id}</option>;
                        })}
                      </select>
                    </label>
                    <label className="field">{t("imgReplace.reasonLabel")} *
                      <select name="retake_reason" value={form.retake_reason} onChange={change}>
                        {["BLURRED", "POOR_LIGHTING", "INCORRECT_ANGLE", "ORAL_REGION_NOT_VISIBLE", "WRONG_IMAGE", "INCOMPLETE_IMAGE", "OTHER"].map(function (reason) {
                          return <option key={reason} value={reason}>{t("imgReplace.reason." + reason)}</option>;
                        })}
                      </select>
                    </label>
                    {form.retake_reason === "OTHER" && <label className="field">{t("imgReplace.otherReason")} *
                      <input name="retake_other_reason" maxLength={300} value={form.retake_other_reason} onChange={change} required />
                    </label>}
                    <label className="field">{t("imgReplace.instructions")} *
                      <textarea name="retake_instructions" rows="3" maxLength={1000} value={form.retake_instructions} onChange={change} required />
                    </label>
                    <p className="muted">{t("imgReplace.patientFacingOnly")}</p>
                  </div>
                )}
                <label className="field">{t("case.impression")}<input name="clinical_impression" value={form.clinical_impression} onChange={change} placeholder={t("case.impressionPlaceholder")} /></label>
                <label className="field">{t("case.observations")}<textarea name="observations" rows="3" value={form.observations} onChange={change} /></label>
                <label className="field">{t("notes")}<textarea name="notes" rows="2" value={form.notes} onChange={change} /></label>
                <label className="check-row"><input type="checkbox" name="is_urgent" checked={form.is_urgent} onChange={change} /> {t("case.markUrgent")}</label>
                <label className="field">{t("case.signature")} *<input name="signed_name" value={form.signed_name} onChange={change} placeholder={user.name} /></label>
                {error && <p className="error-text" role="alert">{errorText}</p>}
                <div className="form-actions"><button className="btn btn-primary" disabled={saving}>{saving ? t("saving") : t("case.signSubmit")}</button></div>
              </form>
            )}
          </section>
        </div>
      </div>

      {bigImage && (
        <Modal title={t(bigImage.oral_view)} wide onClose={function () { setBigImage(null); }}>
          <div className="big-photo-frame">
            <SecureImage className="big-photo" resource={"image:" + bigImage.id} alt={t(bigImage.oral_view)} />
            <AnnotationMarker image={bigImage} fit="contain" />
          </div>
          {bigImage.annotation && bigImage.annotation.note && <p>{t("ins.caseMarker", { note: bigImage.annotation.note })}</p>}
          <p className="muted">{bigImage.quality_notes}</p>
        </Modal>
      )}
      {imageReviewRequest && (
        <Modal title={t("imgReplace.requestAnotherTitle")} onClose={function () { setImageReviewRequest(null); }}>
          <form onSubmit={saveAnotherImageRequest}>
            <label className="field">{t("imgReplace.reasonLabel")} *
              <select value={imageReviewForm.reason} onChange={function (event) {
                setImageReviewForm(Object.assign({}, imageReviewForm, { reason: event.target.value }));
              }}>
                {["BLURRED", "POOR_LIGHTING", "INCORRECT_ANGLE", "ORAL_REGION_NOT_VISIBLE", "WRONG_IMAGE", "INCOMPLETE_IMAGE", "OTHER"].map(function (reason) {
                  return <option key={reason} value={reason}>{t("imgReplace.reason." + reason)}</option>;
                })}
              </select>
            </label>
            {imageReviewForm.reason === "OTHER" && <label className="field">{t("imgReplace.otherReason")} *
              <input required maxLength={300} value={imageReviewForm.other_reason} onChange={function (event) {
                setImageReviewForm(Object.assign({}, imageReviewForm, { other_reason: event.target.value }));
              }} />
            </label>}
            <label className="field">{t("imgReplace.instructions")} *
              <textarea required maxLength={1000} rows={4} value={imageReviewForm.patient_instructions} onChange={function (event) {
                setImageReviewForm(Object.assign({}, imageReviewForm, { patient_instructions: event.target.value }));
              }} />
            </label>
            <p className="muted">{t("imgReplace.patientFacingOnly")}</p>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={function () { setImageReviewRequest(null); }}>{t("cancel")}</button>
              <button className="btn btn-primary">{t("imgReplace.requestAnother")}</button>
            </div>
          </form>
        </Modal>
      )}
      {showReferral && (
        <Modal title={t("case.referralTitle")} wide onClose={function () { setShowReferral(false); }}>
          <ReferralForm patientId={p.id} screeningId={s.id} onCancel={function () { setShowReferral(false); }}
            onSaved={function (r) { setShowReferral(false); setMessage({ key: "case.referralCreated", vars: { id: r.id } }); load(); }} />
        </Modal>
      )}
    </div>
  );
}
export default CaseReviewPage;
