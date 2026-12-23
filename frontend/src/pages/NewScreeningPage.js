import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useLang, LANGUAGES } from "../translations/LanguageContext";
import { HABITS, SYMPTOMS, ORAL_VIEWS, formatDateTime } from "../services/labels";
import * as offlineStore from "../services/offlineStore";
import { enqueueJob, isNetworkError, buildImageForm, pendingPatients } from "../services/syncEngine";
import Modal from "../components/Modal";
import PatientForm from "../components/PatientForm";
import AiResultView from "../components/AiResultView";
import Icon from "../components/Icon";
import { checkQuality, sha256Hex, qualityNotesEnglish } from "../services/imageQuality";
import "./NewScreeningPage.css";

const FREQUENCIES = ["Daily", "Several times a day", "Weekly", "Occasionally", "Quit"];

const MAX_SIZE = 5 * 1024 * 1024; // 5 MB, same limit as the backend
const MIN_SIDE = 480; // the backend rejects images whose shorter side is below this

const PURPOSES = ["CLINICAL_EXAMINATION", "DATA_PROCESSING", "ORAL_PHOTOGRAPHY", "TELEMEDICINE"];
const START_PURPOSES = ["CLINICAL_EXAMINATION", "DATA_PROCESSING"];
const CONSENT_VERSION = "AD-CONSENT-2026.1";
const LIGHT_TIPS = ["daylight", "noFlash", "dry", "steady", "fill"];

// Body sites that can be photographed in each oral view (values match BODY_SITES in the backend)
const SITES_BY_VIEW = {
  TONGUE: ["TONGUE_DORSUM", "TONGUE_LATERAL_LEFT", "TONGUE_LATERAL_RIGHT", "TONGUE_VENTRAL"],
  INNER_CHEEK: ["BUCCAL_MUCOSA_LEFT", "BUCCAL_MUCOSA_RIGHT", "RETROMOLAR_LEFT", "RETROMOLAR_RIGHT"],
  GUMS: ["UPPER_GUMS", "LOWER_GUMS", "UPPER_LIP", "LOWER_LIP"],
  PALATE: ["HARD_PALATE", "SOFT_PALATE"],
  FLOOR_OF_MOUTH: ["FLOOR_OF_MOUTH", "TONGUE_VENTRAL"],
};

// Upload fields for one photo (the same shape is stored in offline sync jobs)
function photoPayload(p) {
  return {
    client_uuid: p.id, oral_view: p.view, body_site: p.site, annotation: p.annotation,
    quality_status: p.quality.status, quality_flags: p.quality.flags,
    quality_metrics: { sharpness: p.quality.sharpness, brightness: p.quality.brightness, glare_pct: p.quality.glare_pct, width: p.quality.width, height: p.quality.height },
    quality_notes: qualityNotesEnglish(p.quality), sha256: p.sha256,
  };
}

function photoStatus(p) { return p.uploaded && p.uploaded.quality_status ? p.uploaded.quality_status : p.quality.status; }
function samePatient(a, b) { return !!a && !!b && (a.id ? a.id === b.id : !!a.client_uuid && a.client_uuid === b.client_uuid); }
function round3(n) { return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000; }

// Photo with its annotation marker. The SVG layer has the photo's own aspect ratio, so the marker stays on the spot.
function PhotoPreview(props) {
  const p = props.photo;
  const a = p.annotation;
  const w = (p.quality && p.quality.width) || 100, h = (p.quality && p.quality.height) || 100;
  function pick(e) {
    if (!props.onPick) return;
    const box = e.currentTarget.getBoundingClientRect();
    props.onPick(round3((e.clientX - box.left) / box.width), round3((e.clientY - box.top) / box.height));
  }
  return (
    <div className={"annot-box" + (props.onPick ? " can-mark" : "")} onClick={pick}>
      <img src={p.url} alt={props.alt} />
      {a && (
        <svg className="annot-layer" viewBox={"0 0 " + w + " " + h} aria-hidden="true">
          <circle className="annot-ring" cx={a.x * w} cy={a.y * h} r={Math.min(w, h) * 0.05} />
          <circle className="annot-dot" cx={a.x * w} cy={a.y * h} r={Math.min(w, h) * 0.012} />
        </svg>
      )}
    </div>
  );
}

function NewScreeningPage() {
  const { t, tv, language } = useLang();
  const [params] = useSearchParams();
  const [step, setStep] = useState(1);
  // error is a translation key, an axios error, an offline-store error ({ i18nKey }) or { key, cause|reason, vars }
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(""); // translation key
  const [busy, setBusy] = useState(false);
  // Offline mode: every step is kept in an encrypted draft and the screening is queued for sync at the end
  const [offline, setOffline] = useState(function () { return navigator.onLine === false; });
  const [draftId, setDraftId] = useState(offlineStore.newUuid); // also the screening client_uuid
  const [drafts, setDrafts] = useState([]);
  const [queued, setQueued] = useState(false);
  const storedPhotos = useRef(new Set());
  const autosave = useRef(Promise.resolve());

  // Step 1
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [patient, setPatient] = useState(null);
  const [consentStatus, setConsentStatus] = useState(null); // server status per purpose, null = unknown
  const [consentChoice, setConsentChoice] = useState({});
  const [consentLang, setConsentLang] = useState(language);
  const [witness, setWitness] = useState("");
  const [photoConsentNow, setPhotoConsentNow] = useState(false);
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [screening, setScreening] = useState(null);
  // Step 2 and 3
  const [habits, setHabits] = useState({});
  const [habitNotes, setHabitNotes] = useState("");
  const [symptoms, setSymptoms] = useState({});
  // Step 4 and 5
  const [photos, setPhotos] = useState([]); // { id (client_uuid), file, url, view, site, annotation, quality, sha256, uploaded }
  const [qualityWarning, setQualityWarning] = useState(null);
  const [view, setView] = useState("TONGUE");
  const [cameraOn, setCameraOn] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  // Step 6
  const [aiConfigured, setAiConfigured] = useState(null);
  const [analyses, setAnalyses] = useState([]);
  const [submitted, setSubmitted] = useState(false);

  const storageOk = offlineStore.isAvailable();

  useEffect(function () {
    api.get("/screenings/ai/status").then(function (r) { setAiConfigured(r.data.configured); }).catch(function () {});
    const pid = params.get("patient");
    if (pid) api.get("/patients/" + pid).then(function (r) { setPatient(r.data); }).catch(function () {});
    if (offlineStore.isAvailable()) offlineStore.listDrafts().then(setDrafts).catch(function () {});
    function onOffline() {
      setOffline(true);
      setNotice("cap.wentOffline");
    }
    window.addEventListener("offline", onOffline);
    if (!navigator.onLine) onOffline();
    return function () {
      window.removeEventListener("offline", onOffline);
      stopCamera();
    };
  }, []);

  // Current consent status of the selected patient (online only)
  useEffect(function () {
    if (!patient || !patient.id || offline) return undefined;
    let alive = true;
    api.get("/patients/" + patient.id + "/consents")
      .then(function (r) { if (alive) setConsentStatus(r.data.status || null); })
      .catch(function () {});
    return function () { alive = false; };
  }, [patient && patient.id, offline]);

  // Offline: photo bytes are saved (encrypted) as soon as they exist in the wizard
  useEffect(function () {
    if (!offline || queued || !storageOk) return;
    photos.forEach(function (p) {
      if (storedPhotos.current.has(p.id)) return;
      storedPhotos.current.add(p.id);
      offlineStore.saveDraftPhoto(draftId, p.id, p.file).catch(function (err) { storedPhotos.current.delete(p.id); setError(err); });
    });
  }, [offline, photos, draftId, queued]);

  // Offline: autosave the draft so closing the app loses nothing
  useEffect(function () {
    if (!offline || queued || !patient || !storageOk) return undefined;
    const timer = setTimeout(function () {
      autosave.current = offlineStore.saveDraft(buildDraft()).catch(function (err) { setError(err); });
    }, 400);
    return function () { clearTimeout(timer); };
  }, [offline, queued, patient, step, consentStatus, consentChoice, consentLang, witness, screening, habits, habitNotes, symptoms, photos, view, draftId]);

  function buildDraft() {
    return {
      id: draftId, step: step, patient: patient, consentStatus: consentStatus, consentChoice: consentChoice, consentLang: consentLang,
      witness: witness, screening: screening ? { id: screening.id } : null, habits: habits, habitNotes: habitNotes, symptoms: symptoms, view: view,
      photos: photos.map(function (p) {
        return { id: p.id, view: p.view, site: p.site, annotation: p.annotation, quality: p.quality, sha256: p.sha256,
          uploaded: p.uploaded ? { id: p.uploaded.id, quality_status: p.uploaded.quality_status } : null };
      }),
    };
  }

  function goOffline() {
    setOffline(true);
    setNotice("cap.wentOffline");
  }

  async function resumeDraft(d) {
    setBusy(true); setError("");
    try {
      storedPhotos.current = new Set();
      const restored = [];
      for (const p of d.photos || []) {
        const blob = await offlineStore.loadDraftPhoto(d.id, p.id);
        if (!blob) continue;
        storedPhotos.current.add(p.id);
        restored.push(Object.assign({}, p, { file: blob, url: URL.createObjectURL(blob) }));
      }
      setDraftId(d.id); setPatient(d.patient || null); setConsentStatus(d.consentStatus || null); setConsentChoice(d.consentChoice || {});
      setConsentLang(d.consentLang || language); setWitness(d.witness || ""); setScreening(d.screening || null);
      setHabits(d.habits || {}); setHabitNotes(d.habitNotes || ""); setSymptoms(d.symptoms || {});
      setPhotos(restored); setView(d.view || "TONGUE"); setOffline(true); setStep(d.step || 1); setDrafts([]);
      setNotice("cap.draftResumed");
    } catch (err) { setError(err); }
    setBusy(false);
  }

  async function discardDraft(d) {
    if (!window.confirm(t("cap.discardDraftConfirm", { name: d.patient ? d.patient.full_name : "-" }))) return;
    try {
      await offlineStore.deleteDraft(d.id);
      setDrafts(drafts.filter(function (x) { return x.id !== d.id; }));
    } catch (err) { setError(err); }
  }

  // Offline-registered patients that are not on the server yet
  async function localMatches(q) {
    const text = q.trim().toLowerCase();
    const list = await pendingPatients().catch(function () { return []; });
    return list.filter(function (p) {
      return !text || [p.full_name, p.mobile, p.village].some(function (v) { return v && String(v).toLowerCase().includes(text); });
    });
  }

  async function searchOffline(local) {
    try {
      const cached = await offlineStore.searchCachedPatients(search);
      setResults(local.concat(cached));
      if (!local.length && !cached.length) setNotice("cap.noCachedPatients");
    } catch (err) { setResults(local); setError(err); }
  }

  async function findPatients(e) {
    e.preventDefault();
    setError(""); setNotice("");
    const local = await localMatches(search);
    if (offline || !navigator.onLine) {
      if (!offline) goOffline();
      await searchOffline(local);
      return;
    }
    try {
      const r = await api.get("/patients", { params: { search: search } });
      setResults(local.concat(r.data));
      offlineStore.cachePatients(r.data).catch(function () {});
    } catch (err) {
      if (isNetworkError(err)) { goOffline(); await searchOffline(local); }
      else setError(err);
    }
  }

  function choosePatient(p) {
    setPatient(p); setConsentStatus(null); setConsentChoice({}); setPhotoConsentNow(false);
  }

  function errorText() {
    if (!error) return "";
    if (typeof error === "string") return t(error);
    if (error.i18nKey) return t(error.i18nKey);
    if (error.key) return t(error.key, Object.assign({ reason: error.cause ? errorMessage(error.cause, t) : error.reason || "" }, error.vars));
    const data = error.response && error.response.data;
    if (data && data.code === "CONSENT_MISSING" && Array.isArray(data.missing)) {
      return errorMessage(error, t) + ": " + data.missing.map(function (m) { return t("consent." + m); }).join(", ");
    }
    return errorMessage(error, t);
  }

  function consentGiven(purpose) { return !!(consentStatus && consentStatus[purpose]); }
  function consentOk(purpose) { return consentGiven(purpose) || !!consentChoice[purpose]; }
  function toggleConsent(purpose, on) { setConsentChoice(Object.assign({}, consentChoice, { [purpose]: on })); }
  function consentBody(purposes) {
    return { purposes: purposes, consent_given: true, language: consentLang, version: CONSENT_VERSION, witness_name: witness };
  }
  // Creates the consent rows and the screening draft once. Later steps call this so a record exists before they save.
  async function ensureScreening() {
    if (screening && screening.id) return screening;
    if (!patient) { setError("selectPatient"); setStep(1); return null; }
    if (offline || !patient.id) return null;
    if (!START_PURPOSES.every(consentOk)) { setError("cap.consentRequiredStart"); setStep(1); return null; }
    const toPost = PURPOSES.filter(function (p) { return consentChoice[p] && !consentGiven(p); });
    if (toPost.length) {
      const c = await api.post("/patients/" + patient.id + "/consents", consentBody(toPost));
      setConsentStatus(c.data.status);
    }
    const r = await api.post("/screenings", { patient_id: patient.id, client_uuid: draftId });
    setScreening(r.data);
    return r.data;
  }
  // Online, photographs need the consent recorded on the server; offline it is recorded during sync
  const photoConsentOk = consentGiven("ORAL_PHOTOGRAPHY") || (offline && !!consentChoice.ORAL_PHOTOGRAPHY);

  // ---------- Step actions ----------
  async function startScreening() {
    if (!patient) { setError("selectPatient"); return; }
    if (!START_PURPOSES.every(consentOk)) { setError("cap.consentRequiredStart"); return; }
    setError(""); setNotice("");
    if (offline || !patient.id) {
      if (!offline) { setOffline(true); setNotice("cap.localPatient"); }
      setStep(2);
      return;
    }
    setBusy(true);
    try {
      const created = await ensureScreening();
      if (created && created.id) setStep(2);
    } catch (err) {
      if (isNetworkError(err)) { goOffline(); setStep(2); }
      else setError(err);
    }
    setBusy(false);
  }

  function habitList() {
    return Object.keys(habits).filter(function (k) { return habits[k].on; }).map(function (k) {
      return { habit: k, duration_years: habits[k].duration_years, frequency: habits[k].frequency, notes: habits[k].notes };
    });
  }
  function symptomList() {
    return Object.keys(symptoms).filter(function (k) { return symptoms[k].on; }).map(function (k) {
      return { symptom: k, duration_weeks: symptoms[k].duration_weeks, notes: symptoms[k].notes };
    });
  }

  async function saveHabits() {
    setError("");
    if (offline || (patient && !patient.id)) { setStep(3); return; }
    setBusy(true);
    try {
      const created = await ensureScreening();
      if (!created || !created.id) { setBusy(false); return; }
      await api.put("/screenings/" + created.id + "/habits", { habits: habitList(), notes: habitNotes });
      setStep(3);
    } catch (err) { if (isNetworkError(err)) { goOffline(); setStep(3); } else setError(err); }
    setBusy(false);
  }

  async function saveSymptoms() {
    setError("");
    if (offline || (patient && !patient.id)) { setStep(4); return; }
    setBusy(true);
    try {
      const created = await ensureScreening();
      if (!created || !created.id) { setBusy(false); return; }
      await api.put("/screenings/" + created.id + "/symptoms", { symptoms: symptomList() });
      setStep(4);
    } catch (err) { if (isNetworkError(err)) { goOffline(); setStep(4); } else setError(err); }
    setBusy(false);
  }

  function updateItem(setter, state, key, field, value) {
    const copy = Object.assign({}, state);
    copy[key] = Object.assign({}, copy[key] || {}, { [field]: value });
    setter(copy);
  }

  async function recordPhotoConsent() {
    setError("");
    if (offline || !patient.id) {
      setConsentChoice(Object.assign({}, consentChoice, { ORAL_PHOTOGRAPHY: true }));
      return;
    }
    setBusy(true);
    try {
      const c = await api.post("/patients/" + patient.id + "/consents", consentBody(["ORAL_PHOTOGRAPHY"]));
      setConsentStatus(c.data.status);
      setConsentChoice(Object.assign({}, consentChoice, { ORAL_PHOTOGRAPHY: true }));
    } catch (err) {
      if (isNetworkError(err)) { goOffline(); setConsentChoice(Object.assign({}, consentChoice, { ORAL_PHOTOGRAPHY: true })); }
      else setError(err);
    }
    setBusy(false);
  }

  // ---------- Camera ----------
  async function openCamera() {
    setError("");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setError("scr.cameraUnsupported"); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } } });
      streamRef.current = stream; setCameraOn(true);
      setTimeout(function () { if (videoRef.current) videoRef.current.srcObject = stream; }, 50);
    } catch (err) { setError({ key: "scr.cameraDenied", reason: err.message }); }
  }
  function stopCamera() {
    if (streamRef.current) streamRef.current.getTracks().forEach(function (tr) { tr.stop(); });
    streamRef.current = null; setCameraOn(false);
  }
  function capturePhoto() {
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    canvas.toBlob(function (blob) {
      addPhoto(new File([blob], "capture-" + Date.now() + ".jpg", { type: "image/jpeg" }));
      stopCamera();
    }, "image/jpeg", 0.92);
  }
  function onFileChosen(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) addPhoto(file);
  }
  async function addPhoto(file) {
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > MAX_SIZE) { setError("invalidImage"); return; }
    setError(""); setBusy(true);
    try {
      const quality = await checkQuality(file, MIN_SIDE);
      if (quality.reject || quality.flags.length) {
        setQualityWarning({ file: file, url: URL.createObjectURL(file), quality: quality });
      } else {
        const photo = { id: offlineStore.newUuid(), file: file, url: URL.createObjectURL(file), view: view, site: SITES_BY_VIEW[view][0],
          annotation: null, quality: quality, sha256: await sha256Hex(file), uploaded: null };
        setPhotos(function (old) { return old.concat([photo]); });
      }
    } catch (err) { setError("invalidImage"); }
    setBusy(false);
  }
  function updatePhoto(id, patch) {
    setPhotos(function (old) { return old.map(function (p) { return p.id === id ? Object.assign({}, p, patch) : p; }); });
  }
  function changeView(p, v) {
    updatePhoto(p.id, { view: v, site: SITES_BY_VIEW[v].includes(p.site) ? p.site : SITES_BY_VIEW[v][0] });
  }
  function placeMarker(p, x, y) {
    updatePhoto(p.id, { annotation: { x: x, y: y, note: p.annotation ? p.annotation.note || "" : "" } });
  }
  function removePhoto(id) {
    const p = photos.find(function (x) { return x.id === id; });
    if (p) URL.revokeObjectURL(p.url);
    if (storedPhotos.current.has(id)) {
      storedPhotos.current.delete(id);
      offlineStore.deleteDraftPhoto(draftId, id).catch(function () {});
    }
    setPhotos(function (old) { return old.filter(function (x) { return x.id !== id; }); });
  }
  function retakePhoto(id) { removePhoto(id); setStep(4); openCamera(); }

  function goToQuality() {
    if (!photoConsentOk) { setError("cap.photoConsentMissing"); return; }
    if (photos.length === 0) { setError("imageRequired"); return; }
    setError(""); stopCamera(); setStep(5);
  }

  // Uploads every photo (only once) with its quality result; offline they stay in the draft
  async function uploadPhotos() {
    setError("");
    if (offline) { setStep(6); return; }
    setBusy(true);
    const updated = [];
    try {
      const created = await ensureScreening();
      if (!created || !created.id) { setBusy(false); return; }
      for (const p of photos) {
        if (p.uploaded) { updated.push(p); continue; }
        const r = await api.post("/screenings/" + created.id + "/images", buildImageForm(Object.assign(photoPayload(p), { blob: p.file })));
        updated.push(Object.assign({}, p, { uploaded: r.data }));
      }
      setPhotos(updated); setStep(6);
    } catch (err) {
      setPhotos(updated.concat(photos.slice(updated.length)));
      if (isNetworkError(err)) { goOffline(); setStep(6); }
      else setError(err);
    }
    setBusy(false);
  }

  async function runAnalysis() {
    setBusy(true); setError("");
    try {
      const created = await ensureScreening();
      if (!created || !created.id) { setBusy(false); return; }
      const r = await api.post("/screenings/" + created.id + "/analyze", {}, { timeout: 600000 });
      setAnalyses(r.data.analyses);
      if (r.data.all_failed) setError("scr.aiFailed");
    } catch (err) { setError({ key: "scr.aiError", cause: err }); }
    setBusy(false);
  }

  async function submitScreening() {
    setBusy(true); setError("");
    try {
      const created = await ensureScreening();
      if (!created || !created.id) { setBusy(false); return; }
      await api.post("/screenings/" + created.id + "/submit");
      setSubmitted(true);
    } catch (err) { setError(err); }
    setBusy(false);
  }

  function openStep(n) {
    if (n === step) return;
    if (step === 4) stopCamera();
    setNotice("");
    setError("");
    setStep(n);
  }

  // Offline: one composite job (consents, habits, symptoms, photos, AI, submit) is queued for the sync engine
  async function saveForSync() {
    if (!photos.length) { setError("imageRequired"); return; }
    setBusy(true); setError("");
    try {
      const progress = { uploaded: {} };
      const consentPurposes = PURPOSES.filter(function (p) { return consentChoice[p] && !consentGiven(p); });
      const consentClientUuids = {};
      consentPurposes.forEach(function (p) { consentClientUuids[p] = offlineStore.newUuid(); });
      if (patient.id) progress.patientId = patient.id;
      if (patient.id && screening) progress.screeningId = screening.id;
      photos.forEach(function (p) { if (p.uploaded) progress.uploaded[p.id] = p.uploaded.id; });
      await enqueueJob({
        id: draftId, type: "screening", client_uuid: draftId, label: patient.full_name,
        patient: patient.id ? { server_id: patient.id } : { client_uuid: patient.client_uuid },
        consents: { purposes: consentPurposes, client_uuids: consentClientUuids, language: consentLang, version: CONSENT_VERSION, witness_name: witness },
        habits: habitList(), notes: habitNotes, symptoms: symptomList(),
        photos: photos.map(function (p) { return Object.assign(photoPayload(p), { blob: p.uploaded ? null : p.file }); }),
        submit: true, progress: progress,
      });
      setQueued(true);
      await autosave.current;
      await offlineStore.deleteDraft(draftId);
    } catch (err) { setError(err); }
    setBusy(false);
  }

  const steps = [t("step1"), t("step2"), t("step3"), t("step4"), t("step5"), t("step6"), t("step7")];
  const activeHabits = HABITS.filter(function (h) { return habits[h] && habits[h].on; });
  const activeSymptoms = SYMPTOMS.filter(function (s) { return symptoms[s] && symptoms[s].on; });
  const subtitle = screening && patient ? t("scr.screeningNo", { id: screening.id }) + " · " + patient.full_name
    : offline && patient ? t("cap.localScreening") + " · " + patient.full_name : t("scr.followSteps");

  return (
    <div className="wizard">
      <div className="page-head"><div><h1>{t("newScreening")}</h1><p>{subtitle}</p></div></div>

      <ol className="stepper">
        {steps.map(function (label, i) {
          const n = i + 1;
          return (
            <li key={n} className={n === step ? "current" : n < step ? "done" : ""}>
              <button type="button" onClick={function () { openStep(n); }}><span>{n < step ? "✓" : n}</span>{label}</button>
            </li>
          );
        })}
      </ol>

      <div className="card wizard-card">
        {offline && (
          <div className="alert alert-warn" role="status"><Icon name="alert" size={18} />
            <p>{storageOk ? t("cap.localMode") : t("off.err.unsupported")}</p></div>
        )}
        {notice && <p className="success-text" role="status">{t(notice)}</p>}
        {error && <p className="error-text" role="alert">{errorText()}</p>}

        {step === 1 && (
          <div>
            {drafts.length > 0 && !patient && (
              <div className="draft-box">
                <h4>{t("cap.resumeTitle")}</h4>
                {drafts.map(function (d) {
                  return (
                    <div key={d.id} className="draft-row">
                      <span><strong>{d.patient ? d.patient.full_name : "-"}</strong> · {t("cap.draftStep", { n: d.step || 1 })} · {formatDateTime(d.updatedAt)}</span>
                      <span className="row-actions">
                        <button className="btn btn-primary btn-sm" disabled={busy} onClick={function () { resumeDraft(d); }}>{t("cap.resumeDraft")}</button>
                        <button className="btn btn-danger btn-sm" onClick={function () { discardDraft(d); }}>{t("off.discard")}</button>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <h3>{t("selectPatient")}</h3>
            <form className="toolbar" onSubmit={findPatients}>
              <input placeholder={t("searchPatientHint")} value={search} onChange={function (e) { setSearch(e.target.value); }} />
              <button className="btn btn-outline">{t("search")}</button>
              <button type="button" className="btn btn-ghost" onClick={function () { setShowNewPatient(true); }}><Icon name="plus" size={16} />{t("addPatient")}</button>
            </form>
            {offline && <p className="muted">{t("cap.offlineSearchHint")}</p>}
            {results.length > 0 && (
              <div className="pick-list">
                {results.map(function (p) {
                  return <button key={p.id || p.client_uuid} type="button" className={"pick-item" + (samePatient(patient, p) ? " picked" : "")} onClick={function () { choosePatient(p); }}>
                    <strong>{p.full_name}</strong><span>{p._offline ? t("off.pendingSync") : p.patient_code} · {t("ageYears", { n: p.age || "-" })} · {p.village}</span></button>;
                })}
              </div>
            )}
            {patient && <div className="selected-patient">{t("scr.selected")}: <strong>{patient.full_name}</strong> {patient._offline ? t("off.pendingSync") : "(" + patient.patient_code + ")"} – {patient.village}</div>}

            <div className="consent-panel">
              <h4>{t("cap.consentTitle")}</h4>
              <p className="muted">{t("cap.consentIntro")}</p>
              {patient && offline && <p className="muted">{t("cap.consentStatusOffline")}</p>}
              {PURPOSES.map(function (p) {
                const given = consentGiven(p);
                const missing = error === "cap.consentRequiredStart" && START_PURPOSES.includes(p) && !consentOk(p);
                return (
                  <label key={p} className={"check-row consent-purpose" + (given ? " given" : "") + (missing ? " missing" : "")}>
                    <input type="checkbox" checked={given || !!consentChoice[p]} disabled={given} onChange={function (e) { toggleConsent(p, e.target.checked); }} />
                    <span className="consent-text">
                      <strong>{t("consent." + p)}{START_PURPOSES.includes(p) ? " *" : ""}</strong>
                      <span className="muted">{t("cap.consentHelp." + p)}</span>
                      {given && <span className="chip consent-chip">{t("cap.alreadyGiven")}</span>}
                    </span>
                  </label>
                );
              })}
              {!consentOk("ORAL_PHOTOGRAPHY") && <p className="consent-photo-note">{t("cap.photoConsentExplain")}</p>}
              <div className="consent-meta">
                <label className="field">{t("cap.consentLanguage")}
                  <select value={consentLang} onChange={function (e) { setConsentLang(e.target.value); }}>
                    {LANGUAGES.map(function (l) { return <option key={l.code} value={l.code}>{l.label}</option>; })}
                  </select>
                </label>
                <label className="field">{t("cap.consentVersion")}<input value={CONSENT_VERSION} readOnly /></label>
                <label className="field">{t("scr.witness")}<input value={witness} onChange={function (e) { setWitness(e.target.value); }} /></label>
              </div>
              <p className="muted">{t("cap.requiredMark")}</p>
            </div>
            <div className="form-actions">
              {error && <p className="error-text" role="alert">{errorText()}</p>}
              <button type="button" className="btn btn-primary" disabled={busy} onClick={startScreening}>{busy ? t("loading") : t("recordConsent")}</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <h3>{t("step2")}</h3>
            <div className="item-grid">
              {HABITS.map(function (h) {
                const item = habits[h] || {};
                return (
                  <div key={h} className={"item-box" + (item.on ? " on" : "")}>
                    <label className="check-row"><input type="checkbox" checked={!!item.on} onChange={function (e) { updateItem(setHabits, habits, h, "on", e.target.checked); }} /> {t(h)}</label>
                    {item.on && (
                      <div className="item-fields">
                        <input type="number" min="0" placeholder={t("duration")} value={item.duration_years || ""} onChange={function (e) { updateItem(setHabits, habits, h, "duration_years", e.target.value); }} />
                        <select value={item.frequency || ""} onChange={function (e) { updateItem(setHabits, habits, h, "frequency", e.target.value); }}>
                          <option value="">{t("frequency")}</option>{FREQUENCIES.map(function (f) { return <option key={f} value={f}>{tv("freq", f)}</option>; })}
                        </select>
                        <input placeholder={t("notes")} value={item.notes || ""} onChange={function (e) { updateItem(setHabits, habits, h, "notes", e.target.value); }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <label className="field">{t("medicalHistory")} / {t("notes")}<textarea rows="2" value={habitNotes} onChange={function (e) { setHabitNotes(e.target.value); }} /></label>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={function () { openStep(1); }}>{t("previous")}</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={saveHabits}>{t("saveNext")}</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <h3>{t("step3")}</h3>
            <div className="item-grid">
              {SYMPTOMS.map(function (s) {
                const item = symptoms[s] || {};
                return (
                  <div key={s} className={"item-box" + (item.on ? " on" : "")}>
                    <label className="check-row"><input type="checkbox" checked={!!item.on} onChange={function (e) { updateItem(setSymptoms, symptoms, s, "on", e.target.checked); }} /> {t(s)}</label>
                    {item.on && (
                      <div className="item-fields">
                        <input type="number" min="0" placeholder={t("durationWeeks")} value={item.duration_weeks || ""} onChange={function (e) { updateItem(setSymptoms, symptoms, s, "duration_weeks", e.target.value); }} />
                        <input placeholder={t("notes")} value={item.notes || ""} onChange={function (e) { updateItem(setSymptoms, symptoms, s, "notes", e.target.value); }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="form-actions">
              <button className="btn btn-ghost" onClick={function () { setStep(2); }}>{t("previous")}</button>
              <button className="btn btn-primary" disabled={busy} onClick={saveSymptoms}>{t("saveNext")}</button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div>
            <h3>{t("step4")}</h3>
            {!photoConsentOk && (
              <div className="alert alert-warn consent-block" role="alert">
                <Icon name="alert" size={18} />
                <div>
                  <p><strong>{t("cap.photoConsentMissing")}</strong></p>
                  <p>{t("cap.photoConsentExplain")}</p>
                  <label className="check-row"><input type="checkbox" checked={photoConsentNow} onChange={function (e) { setPhotoConsentNow(e.target.checked); }} /> {t("cap.photoConsentNow")}</label>
                  {offline && <p className="muted">{t("cap.photoConsentOfflineNote")}</p>}
                  <button className="btn btn-primary btn-sm" disabled={busy || !photoConsentNow} onClick={recordPhotoConsent}>{t("cap.recordPhotoConsent")}</button>
                </div>
              </div>
            )}
            {photoConsentOk && (
              <div>
                <div className="toolbar">
                  <label className="field-inline">{t("oralView")}
                    <select value={view} onChange={function (e) { setView(e.target.value); }}>{ORAL_VIEWS.map(function (v) { return <option key={v} value={v}>{t(v)}</option>; })}</select>
                  </label>
                  {!cameraOn && <button className="btn btn-outline" disabled={busy} onClick={openCamera}><Icon name="camera" size={16} />{t("openCamera")}</button>}
                  <label className="btn btn-outline file-btn"><Icon name="download" size={16} className="icon-flip" />{t("uploadImage")}<input type="file" accept="image/jpeg,image/png" onChange={onFileChosen} /></label>
                </div>

                <div className="guide-card">
                  <h4><Icon name="camera" size={16} /> {t("cap.guideTitle", { view: t(view) })}</h4>
                  <p><strong>{t("cap.frameLabel")}</strong> {t("cap.frame." + view)}</p>
                  <p><strong>{t("cap.lightLabel")}</strong></p>
                  <ul>{LIGHT_TIPS.map(function (k) { return <li key={k}>{t("cap.light." + k)}</li>; })}</ul>
                  <p className="guide-notice"><Icon name="info" size={16} /> {t("cap.supplementNotice")}</p>
                </div>

                {cameraOn && (
                  <div className="camera-box">
                    <div className="camera-stage">
                      <video ref={videoRef} autoPlay playsInline muted />
                      <div className="camera-frame" aria-hidden="true"><span>{t(view)}</span></div>
                    </div>
                    <p className="camera-tip">{t("cap.frame." + view)}</p>
                    <div className="form-actions"><button className="btn btn-ghost" onClick={stopCamera}>{t("cancel")}</button><button className="btn btn-primary" disabled={busy} onClick={capturePhoto}><Icon name="camera" size={16} />{t("capture")}</button></div>
                  </div>
                )}
                <p className="muted">{t("scr.photoHint")} {t("cap.minSize", { min: MIN_SIDE })}</p>
                {busy && <p className="muted">{t("cap.checking")}</p>}
                <div className="photo-grid">
                  {photos.map(function (p) {
                    const locked = !!p.uploaded;
                    return (
                      <div key={p.id} className="photo-card">
                        <PhotoPreview photo={p} alt={t(p.view)} onPick={locked ? null : function (x, y) { placeMarker(p, x, y); }} />
                        <p className="annot-hint">{p.annotation ? t("cap.markerPlaced") : t("cap.tapToMark")}</p>
                        {p.annotation && !locked && (
                          <div className="annot-fields">
                            <input placeholder={t("cap.markerNote")} maxLength="140" value={p.annotation.note || ""}
                              onChange={function (e) { updatePhoto(p.id, { annotation: Object.assign({}, p.annotation, { note: e.target.value }) }); }} />
                            <button className="btn btn-ghost btn-sm" onClick={function () { updatePhoto(p.id, { annotation: null }); }}>{t("cap.clearMarker")}</button>
                          </div>
                        )}
                        <label className="photo-field">{t("oralView")}
                          <select value={p.view} disabled={locked} onChange={function (e) { changeView(p, e.target.value); }}>
                            {ORAL_VIEWS.map(function (v) { return <option key={v} value={v}>{t(v)}</option>; })}
                          </select>
                        </label>
                        <label className="photo-field">{t("cap.bodySite")}
                          <select value={p.site} disabled={locked} onChange={function (e) { updatePhoto(p.id, { site: e.target.value }); }}>
                            {SITES_BY_VIEW[p.view].map(function (s) { return <option key={s} value={s}>{t("site." + s)}</option>; })}
                          </select>
                        </label>
                        {p.quality.flags.length > 0 && <div className="chips">{p.quality.flags.map(function (f) { return <span key={f} className="chip chip-flag">{t("qflag." + f)}</span>; })}</div>}
                        {!locked && <div className="row-actions"><button className="btn btn-ghost btn-sm" onClick={function () { retakePhoto(p.id); }}>{t("retake")}</button><button className="btn btn-danger btn-sm" onClick={function () { removePhoto(p.id); }}>{t("remove")}</button></div>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="form-actions">
              <button className="btn btn-ghost" onClick={function () { stopCamera(); setStep(3); }}>{t("previous")}</button>
              <button className="btn btn-primary" disabled={busy || !photoConsentOk} onClick={goToQuality}>{t("next")}</button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div>
            <h3>{t("step5")}</h3>
            <p className="muted">{t("scr.qualityHint")}</p>
            <div className="photo-grid">
              {photos.map(function (p) {
                const q = p.quality;
                const status = photoStatus(p);
                return (
                  <div key={p.id} className={"photo-card quality-" + status.toLowerCase()}>
                    <PhotoPreview photo={p} alt={t(p.view)} />
                    <strong>{t(p.view)} · {t("site." + p.site)}</strong>
                    <span className="muted">{t("scr.sharpness")} {q.sharpness} · {t("scr.brightness")} {q.brightness} · {t("cap.glare")} {q.glare_pct}% · {q.width}×{q.height}</span>
                    {q.flags.length > 0 && <div className="chips">{q.flags.map(function (f) { return <span key={f} className="chip chip-flag">{t("qflag." + f)}</span>; })}</div>}
                    <strong>{t("imgReplace.qualityStatus")}: {t("st." + status)}</strong>
                    {!p.uploaded && status === "POOR" && <button className="btn btn-outline btn-sm" onClick={function () { retakePhoto(p.id); }}><Icon name="camera" size={14} />{t("retake")}</button>}
                  </div>
                );
              })}
            </div>
            <div className="form-actions">
              <button className="btn btn-ghost" onClick={function () { setStep(4); }}>{t("previous")}</button>
              <button className="btn btn-primary" disabled={busy || photos.length === 0} onClick={uploadPhotos}>{busy ? t("uploading") : t("saveNext")}</button>
            </div>
          </div>
        )}

        {step === 6 && (
          <div>
            <h3>{t("step6")}</h3>
            {offline ? (
              <div className="alert alert-info"><Icon name="info" size={18} /><p>{t("cap.aiAfterSync")}</p></div>
            ) : (
              <div>
                {aiConfigured === false && <p className="error-text">{t("scr.aiNotConfigured")}</p>}
                <button className="btn btn-primary" disabled={busy} onClick={runAnalysis}>{busy ? t("scr.analysing") : t("runAnalysis")}</button>
                <div className="analysis-list">
                  {analyses.map(function (a) { return <AiResultView key={a.id} analysis={a} />; })}
                </div>
              </div>
            )}
            <div className="form-actions">
              <button className="btn btn-ghost" onClick={function () { setStep(5); }}>{t("previous")}</button>
              <button className="btn btn-primary" onClick={function () { setStep(7); }}>{t("next")}</button>
            </div>
          </div>
        )}

        {step === 7 && !patient && (
          <div>
            <h3>{t("step7")}</h3>
            <p className="error-text">{t("selectPatient")}</p>
            <div className="form-actions"><button type="button" className="btn btn-primary" onClick={function () { openStep(1); }}>{t("step1")}</button></div>
          </div>
        )}

        {step === 7 && patient && (
          <div>
            <h3>{t("step7")}</h3>
            <div className="summary-grid">
              <div><h4>{t("step1")}</h4><p>{patient.full_name} · {patient._offline ? t("off.pendingSync") : patient.patient_code}<br />{t("ageYears", { n: patient.age || "-" })} · {tv("gender", patient.gender)} · {patient.village}</p></div>
              <div><h4>{t("step2")}</h4><p>{activeHabits.length ? activeHabits.map(function (h) { return t(h); }).join(", ") : t("rep.noneReported")}</p></div>
              <div><h4>{t("step3")}</h4><p>{activeSymptoms.length ? activeSymptoms.map(function (s) { return t(s); }).join(", ") : t("rep.noneReported")}</p></div>
              <div><h4>{t("step4")}</h4><p>{t("scr.photos", { n: photos.length })}: {photos.map(function (p) { return t(p.view) + " – " + t("site." + p.site) + " (" + tv("st", photoStatus(p)) + ")"; }).join(", ")}</p></div>
              <div><h4>{t("step6")}</h4><p>{offline ? t("cap.aiAfterSyncShort") : analyses.length ? t("scr.aiSummary", { ok: analyses.filter(function (a) { return a.status === "SUCCESS"; }).length, total: analyses.length }) : t("scr.notRun")}</p></div>
            </div>
            {offline ? (
              queued ? (
                <div className="done-box">
                  <p className="success-text">{t("cap.queuedDone")}</p>
                  <Link className="btn btn-outline" to="/sync">{t("syncCenter")}</Link>
                  <a className="btn btn-ghost" href="/screening/new"><Icon name="plus" size={16} />{t("newScreening")}</a>
                </div>
              ) : (
                <div>
                  <p className="muted">{t("cap.saveForSyncHint")}</p>
                  <div className="form-actions">
                    <button className="btn btn-ghost" onClick={function () { setStep(6); }}>{t("previous")}</button>
                    <button className="btn btn-primary" disabled={busy || !storageOk} onClick={saveForSync}>{t("cap.saveForSync")}</button>
                  </div>
                </div>
              )
            ) : submitted ? (
              <div className="done-box">
                <p className="success-text">{t("scr.submitted")}</p>
                <Link className="btn btn-outline" to={"/patients/" + patient.id}>{t("scr.viewPatient")}</Link>
                <Link className="btn btn-primary" to={"/cases/" + screening.id}>{t("scr.viewCase")}</Link>
                <a className="btn btn-ghost" href="/screening/new"><Icon name="plus" size={16} />{t("newScreening")}</a>
              </div>
            ) : (
              <div className="form-actions">
                <button className="btn btn-ghost" onClick={function () { setStep(6); }}>{t("previous")}</button>
                <button className="btn btn-primary" disabled={busy} onClick={submitScreening}>{t("submitScreening")}</button>
              </div>
            )}
          </div>
        )}
      </div>

      {showNewPatient && (
        <Modal title={t("addPatient")} wide onClose={function () { setShowNewPatient(false); }}>
          <PatientForm onCancel={function () { setShowNewPatient(false); }} onSaved={function (p) {
            setShowNewPatient(false); choosePatient(p); setResults([p]);
            if (p._offline) setNotice("off.patientSavedOffline");
          }} />
        </Modal>
      )}
      {qualityWarning && (
        <Modal title={t("imgReplace.notSuitable")} onClose={function () {
          URL.revokeObjectURL(qualityWarning.url); setQualityWarning(null);
        }}>
          <div className="image-quality-warning">
            <img src={qualityWarning.url} alt={t("imgReplace.preview")} />
            <p>{t("imgReplace.rejectionHelp")}</p>
            <p><strong>{t("imgReplace.qualityStatus")}:</strong> {t("st.POOR")}</p>
            <ul>{(qualityWarning.quality.reject ? [qualityWarning.quality.reject] : qualityWarning.quality.flags).map(function (flag) {
              return <li key={flag}>{t("qflag." + flag)}</li>;
            })}</ul>
            <p>{t("imgReplace.captureInstructions")}</p>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={function () {
                URL.revokeObjectURL(qualityWarning.url); setQualityWarning(null);
              }}>{t("cancel")}</button>
              <button type="button" className="btn btn-primary" onClick={function () {
                URL.revokeObjectURL(qualityWarning.url); setQualityWarning(null); openCamera();
              }}><Icon name="camera" size={16} />{t("imgReplace.retake")}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default NewScreeningPage;
