import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Icon from "../components/Icon";
import { formatDate, formatDateTime } from "../services/labels";
import "./PatientProfilePage.css";

const ICONS = { REGISTRATION: "fileText", CONSENT: "shield", SCREENING: "clipboard", PHOTO: "camera", AI_ANALYSIS: "target", MO_REVIEW: "clipboardCheck", REFERRAL: "referral",
  APPOINTMENT: "calendar", CONSULTATION: "video", DIAGNOSTIC: "flask", FOLLOW_UP: "phone", DIAGNOSIS: "stethoscope", TREATMENT: "activity", CONTACT_ATTEMPT: "smartphone", REMINDER: "bell" };
const PURPOSES = ["CLINICAL_EXAMINATION", "ORAL_PHOTOGRAPHY", "TELEMEDICINE", "DATA_PROCESSING"];
const CONSENT_ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST"];

function PatientProfilePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t, tv, language } = useLang();
  const [patient, setPatient] = useState(null);
  const [history, setHistory] = useState([]);
  const [screenings, setScreenings] = useState([]);
  const [consents, setConsents] = useState(null);
  const [outcomes, setOutcomes] = useState(null);
  const [error, setError] = useState(null);
  const [consentForm, setConsentForm] = useState({ purposes: [], consent_given: true, language: language, witness_name: "" });
  const [consentError, setConsentError] = useState(null);
  const [consentMessage, setConsentMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const canConsent = CONSENT_ROLES.includes(user.role);

  function loadHistory() {
    api.get("/patients/" + id + "/history").then(function (r) { setHistory(r.data); }).catch(function () {});
  }
  function loadConsents() {
    api.get("/patients/" + id + "/consents").then(function (r) { setConsents(r.data); }).catch(function (e) { setConsentError(e); });
  }
  useEffect(function () {
    Promise.all([api.get("/patients/" + id), api.get("/patients/" + id + "/history"), api.get("/screenings", { params: { patient_id: id } })])
      .then(function (r) { setPatient(r[0].data); setHistory(r[1].data); setScreenings(r[2].data); })
      .catch(function (e) { setError(e); });
    loadConsents();
    api.get("/outcomes", { params: { patient_id: id } }).then(function (r) { setOutcomes(r.data); }).catch(function () { setOutcomes({ diagnoses: [], treatments: [] }); });
  }, [id]);

  function togglePurpose(p) {
    const has = consentForm.purposes.includes(p);
    setConsentForm(Object.assign({}, consentForm, { purposes: has ? consentForm.purposes.filter(function (x) { return x !== p; }) : consentForm.purposes.concat([p]) }));
  }

  async function saveConsent(e) {
    e.preventDefault();
    if (!consentForm.purposes.length) { setConsentError("err.CONSENT_PURPOSE_REQUIRED"); return; }
    setSaving(true); setConsentError(null); setConsentMessage("");
    try {
      await api.post("/patients/" + id + "/consents", { purposes: consentForm.purposes, consent_given: consentForm.consent_given, language: consentForm.language, witness_name: consentForm.witness_name.trim() || undefined });
      setConsentMessage(consentForm.consent_given ? "wf.consent.savedGiven" : "wf.consent.savedWithdrawn");
      setConsentForm({ purposes: [], consent_given: true, language: language, witness_name: "" });
      loadConsents(); loadHistory();
    } catch (err) { setConsentError(err); }
    setSaving(false);
  }

  // Timeline text from structured params, in the selected language. Stored values (hospital, test name, facility) stay as recorded.
  function timelineText(h) {
    const p = h.params || {};
    if (h.type === "CONSENT" && p.purpose) return t("tl.CONSENT_PURPOSE", { purpose: tv("consent", p.purpose), decision: p.given === false ? t("consent.withdrawn") : t("consent.given") });
    if (h.type === "DIAGNOSIS") return t("tl.DIAGNOSIS", { category: tv("dxcat", p.category) });
    if (h.type === "TREATMENT") return t("tl.TREATMENT", { status: tv("tx", p.status), facility: p.facility ? " – " + p.facility : "" });
    if (h.type === "CONTACT_ATTEMPT") return t("tl.CONTACT_ATTEMPT", { channel: tv("wf.ch", p.channel), outcome: tv("wf.out", p.outcome) });
    if (h.type === "REMINDER") return t("tl.REMINDER", { channel: tv("wf.remch", p.channel), status: tv("wf.remst", p.status) });
    return t("tl." + h.type, {
      code: p.code || "", id: p.id || "", status: p.status ? tv("st", p.status) : "", view: p.view ? t(p.view) : "",
      quality: p.quality ? tv("st", p.quality) : "", decision: p.decision ? tv("decision", p.decision) : "",
      impression: p.impression ? " / " + tv("impression", p.impression) : "", hospital: p.hospital || "", priority: p.priority ? tv("priority", p.priority) : "",
      date: p.date ? formatDate(p.date) : "", time: p.time || "", outcome: p.outcome ? tv("outcome", p.outcome) : t("tl.notesAdded"),
      test: p.test ? tv("inv", p.test) : "", task: p.task ? tv("task", p.task) : "",
    });
  }

  function consentState(p) {
    if (consents.status[p]) return "given";
    return consents.history.some(function (h) { return h.purpose === p; }) ? "withdrawn" : "none";
  }

  if (error) return <div className="card error-text">{errorMessage(error, t)}</div>;
  if (!patient) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
  const consentErrorText = !consentError ? "" : typeof consentError === "string" ? t(consentError) : errorMessage(consentError, t);

  return (
    <div>
      <div className="page-head">
        <div><h1>{patient.full_name}</h1><p>{patient.patient_code} · {t("ageYears", { n: patient.age || "-" })} · {tv("gender", patient.gender)} {!patient.is_active && "· " + t("deactivatedTag")}</p></div>
        <Link className="btn btn-primary" to={"/screening/new?patient=" + patient.id}><Icon name="plus" size={16} />{t("newScreening")}</Link>
      </div>
      <div className="profile-grid">
        <div>
          <div className="card">
            <h3>{t("pprof.details")}</h3>
            <div className="info-list">
              <div><span>{t("mobile")}</span><strong>{patient.mobile}</strong></div>
              <div><span>{t("dob")}</span><strong>{formatDate(patient.date_of_birth)}</strong></div>
              <div><span>{t("village")}</span><strong>{patient.village}</strong></div>
              <div><span>{t("habitation")}</span><strong>{patient.habitation || "-"}</strong></div>
              <div><span>{t("gramPanchayat")}</span><strong>{patient.gram_panchayat || "-"}</strong></div>
              <div><span>{t("mandal")}</span><strong>{patient.mandal || "-"}</strong></div>
              <div><span>{t("phc")}</span><strong>{patient.phc || "-"}</strong></div>
            </div>
            <p><strong>{t("medicalHistory")}:</strong> {patient.medical_history || "-"}</p>
            <p><strong>{t("previousScreening")}:</strong> {patient.previous_screening_history || "-"}</p>
            <p><strong>{t("co.previousReferral")}:</strong> {patient.previous_referral_history || "-"}</p>
          </div>

          <div className="card" id="consents">
            <h3>{t("profile.consents")}</h3>
            {!consents && !consentError && <p className="muted">{t("loading")}</p>}
            {consents && (
              <>
                <div className="consent-status">
                  {PURPOSES.map(function (p) {
                    const s = consentState(p);
                    return <span key={p} className={"consent-chip consent-" + s}><Icon name={s === "given" ? "check" : s === "withdrawn" ? "x" : "help"} size={14} />{tv("consent", p)}: <strong>{s === "given" ? t("consent.given") : s === "withdrawn" ? t("consent.withdrawn") : t("wf.consent.notRecorded")}</strong></span>;
                  })}
                </div>
                <p className="muted consent-note">{t("wf.consent.appendOnly")}</p>
                {consents.history.length === 0 ? <p className="muted">{t("profile.noConsents")}</p> : (
                  <div className="table-wrap">
                    <table className="data">
                      <thead><tr><th>{t("wf.consent.purpose")}</th><th>{t("wf.consent.decision")}</th><th>{t("language")}</th><th>{t("wf.consent.version")}</th><th>{t("wf.consent.recordedBy")}</th><th>{t("time")}</th></tr></thead>
                      <tbody>
                        {consents.history.map(function (h) {
                          return (
                            <tr key={h.id}>
                              <td>{tv("consent", h.purpose)}</td>
                              <td>{h.consent_given ? <span className="badge badge-green">{t("consent.given")}</span> : <span className="badge badge-red">{t("consent.withdrawn")}</span>}</td>
                              <td>{tv("wf.lang", h.consent_language)}</td><td>{h.consent_version || "-"}</td>
                              <td>{h.recorded_by_name || "-"}{h.witness_name && <><br /><small className="muted">{t("wf.consent.witness", { name: h.witness_name })}</small></>}</td>
                              <td>{formatDateTime(h.created_at)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {canConsent && consents && (
              <form className="consent-form" onSubmit={saveConsent}>
                <h4>{t("wf.consent.record")}</h4>
                <fieldset className="consent-fieldset">
                  <legend>{t("wf.consent.purposes")}</legend>
                  {PURPOSES.map(function (p) { return <label key={p} className="check-row"><input type="checkbox" checked={consentForm.purposes.includes(p)} onChange={function () { togglePurpose(p); }} />{tv("consent", p)}</label>; })}
                </fieldset>
                <fieldset className="consent-fieldset">
                  <legend>{t("wf.consent.decision")}</legend>
                  <label className="check-row"><input type="radio" name="consent_given" checked={consentForm.consent_given} onChange={function () { setConsentForm(Object.assign({}, consentForm, { consent_given: true })); }} />{t("wf.consent.give")}</label>
                  <label className="check-row"><input type="radio" name="consent_given" checked={!consentForm.consent_given} onChange={function () { setConsentForm(Object.assign({}, consentForm, { consent_given: false })); }} />{t("wf.consent.withdraw")}</label>
                </fieldset>
                <div className="form-grid">
                  <label>{t("wf.consent.formLanguage")}<select value={consentForm.language} onChange={function (e) { setConsentForm(Object.assign({}, consentForm, { language: e.target.value })); }}><option value="en">{t("wf.lang.en")}</option><option value="te">{t("wf.lang.te")}</option></select></label>
                  <label>{t("scr.witness")}<input value={consentForm.witness_name} onChange={function (e) { setConsentForm(Object.assign({}, consentForm, { witness_name: e.target.value })); }} /></label>
                </div>
                <p className="muted consent-note">{t("wf.consent.versionNote", { version: consents.current_version })}</p>
                {consentError && <p className="error-text" role="alert">{consentErrorText}</p>}
                {consentMessage && <p className="success-text" role="status">{t(consentMessage)}</p>}
                <div className="form-actions"><button className={consentForm.consent_given ? "btn btn-primary" : "btn btn-danger"} disabled={saving}>{saving ? t("saving") : consentForm.consent_given ? t("wf.consent.saveGiven") : t("wf.consent.saveWithdrawn")}</button></div>
              </form>
            )}
            {!canConsent && consentError && <p className="error-text" role="alert">{consentErrorText}</p>}
          </div>

          <div className="card">
            <h3>{t("wf.dx.title")}</h3>
            {!outcomes && <p className="muted">{t("loading")}</p>}
            {outcomes && (
              <>
                <h4>{t("wf.dx.recorded")}</h4>
                {outcomes.diagnoses.length === 0 && <p className="muted">{t("wf.dx.none")}</p>}
                {outcomes.diagnoses.map(function (d) {
                  return (
                    <div key={d.id} className="outcome-item">
                      <strong>{tv("dxcat", d.category)}</strong> {d.is_simulated && <span className="badge badge-amber">{t("dxcat.simulated")}</span>}
                      {d.summary && <p>{d.summary}</p>}
                      <small className="muted">{formatDateTime(d.created_at)} · {t("wf.dx.enteredBy", { name: d.entered_by_name || "-" })}{d.referral_id && <> · <Link to={"/referrals/" + d.referral_id + "#outcomes"}>{t("rd.title", { id: d.referral_id })}</Link></>}</small>
                    </div>
                  );
                })}
                <h4>{t("wf.tx.title")}</h4>
                {outcomes.treatments.length === 0 && <p className="muted">{t("wf.tx.none")}</p>}
                {outcomes.treatments.map(function (x) {
                  return (
                    <div key={x.id} className="outcome-item">
                      <StatusBadge value={x.status} label={tv("tx", x.status)} /> {x.facility && <strong>{x.facility}</strong>}
                      <p className="muted">{t("wf.tx.started")}: {formatDate(x.started_on)} · {t("wf.tx.completed")}: {formatDate(x.completed_on)} · {t("wf.tx.nextFollowup")}: {formatDate(x.next_followup_date)}</p>
                      {x.notes && <p>{x.notes}</p>}
                      <small className="muted">{formatDateTime(x.updated_at)}{x.updated_by_name ? " · " + x.updated_by_name : ""}{x.referral_id && <> · <Link to={"/referrals/" + x.referral_id + "#outcomes"}>{t("rd.title", { id: x.referral_id })}</Link></>}</small>
                    </div>
                  );
                })}
              </>
            )}
          </div>

          <div className="card">
            <h3>{t("pprof.screenings")}</h3>
            {screenings.length === 0 && <p className="muted">{t("noData")}</p>}
            {screenings.map(function (s) {
              return <Link key={s.id} to={"/cases/" + s.id} className="profile-screening"><span>#{s.id} · {formatDate(s.screening_date)} · {t("scr.photos", { n: s.image_count })}</span><StatusBadge value={s.status} /></Link>;
            })}
          </div>
        </div>
        <div className="card">
          <h3>{t("pprof.timeline")}</h3>
          <ol className="timeline">
            {history.map(function (h, i) {
              return <li key={i}><span className="tl-icon"><Icon name={ICONS[h.type] || "info"} size={16} /></span><div><strong>{tv("tlType", h.type)}</strong><p>{h.params ? timelineText(h) : h.detail}</p><small>{formatDateTime(h.at)}</small></div></li>;
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}
export default PatientProfilePage;
