import { useState } from "react";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import { newUuid, cachePatients } from "../services/offlineStore";
import { enqueueJob, isNetworkError } from "../services/syncEngine";

const EMPTY = { full_name: "", age: "", date_of_birth: "", gender: "", mobile: "", village: "", habitation: "", gram_panchayat: "", mandal: "", phc: "", medical_history: "", previous_screening_history: "", previous_referral_history: "" };

// Add / edit patient form. Calls onSaved(patient) after success.
// New patients get a client_uuid so a retried submit can never create a duplicate. When the device is offline (or the
// server cannot be reached) the patient is saved on the device as a sync job and onSaved receives a local record
// { id: null, client_uuid, _offline: true, ... }.
function PatientForm(props) {
  const { user } = useAuth();
  const { t } = useLang();
  const start = props.patient ? Object.assign({}, EMPTY, props.patient, { date_of_birth: props.patient.date_of_birth ? props.patient.date_of_birth.slice(0, 10) : "" }) : Object.assign({}, EMPTY);
  if (!props.patient && user.role === "HEALTH_WORKER") start.phc = user.phc || "";
  const [form, setForm] = useState(start);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [clientUuid] = useState(function () { return props.patient ? null : newUuid(); });

  function change(e) {
    const next = Object.assign({}, form, { [e.target.name]: e.target.value });
    // Auto-calculate age from date of birth
    if (e.target.name === "date_of_birth" && e.target.value) {
      next.age = Math.floor((Date.now() - new Date(e.target.value)) / (365.25 * 864e5));
    }
    setForm(next);
  }

  async function saveOffline() {
    const data = Object.assign({}, form);
    await enqueueJob({ id: clientUuid, type: "patient", client_uuid: clientUuid, label: data.full_name, data: data });
    setNotice("off.patientSavedOffline");
    props.onSaved(Object.assign({}, data, { id: null, client_uuid: clientUuid, _offline: true, patient_code: t("off.pendingSync") }));
  }

  async function save(e) {
    e.preventDefault();
    if (!form.full_name.trim() || !form.gender || !form.mobile || !form.village.trim()) { setError("required"); return; }
    if (!/^[6-9][0-9]{9}$/.test(form.mobile)) { setError("invalidMobile"); return; }
    if (user.role === "HEALTH_WORKER" && !user.phc) { setError("phcRequired"); return; }
    setSaving(true); setError(null); setNotice(null);
    try {
      if (props.patient) {
        const res = await api.put("/patients/" + props.patient.id, form);
        props.onSaved(res.data);
      } else if (!navigator.onLine) {
        await saveOffline();
      } else {
        try {
          const res = await api.post("/patients", Object.assign({}, form, { client_uuid: clientUuid }));
          cachePatients([res.data]).catch(function () {});
          props.onSaved(res.data);
        } catch (err) {
          if (!isNetworkError(err)) throw err;
          await saveOffline();
        }
      }
    } catch (err) { setError(err); }
    setSaving(false);
  }

  function errorText() {
    if (typeof error === "string") return t(error);
    if (error.i18nKey) return t(error.i18nKey);
    return errorMessage(error, t);
  }

  return (
    <form className="form-grid" onSubmit={save}>
      {props.patient && <label>{t("patientId")}<input value={props.patient.patient_code} disabled /></label>}
      <label className={props.patient ? "" : "span-2"}>{t("patientName")} *<input name="full_name" maxLength="120" value={form.full_name} onChange={change} /></label>
      <label>{t("dob")}<input type="date" name="date_of_birth" value={form.date_of_birth} onChange={change} max={new Date().toISOString().slice(0, 10)} /></label>
      <label>{t("age")}<input type="number" name="age" min="0" max="120" step="1" value={form.age} onChange={change} /></label>
      <label>{t("gender")} *<select name="gender" value={form.gender} onChange={change}><option value="">--</option><option value="MALE">{t("male")}</option><option value="FEMALE">{t("female")}</option><option value="OTHER">{t("other")}</option></select></label>
      <label>{t("mobile")} *<input name="mobile" inputMode="numeric" maxLength="10" value={form.mobile} onChange={change} /></label>
      <label>{t("village")} *<input name="village" maxLength="100" value={form.village} onChange={change} /></label>
      <label>{t("habitation")}<input name="habitation" maxLength="100" value={form.habitation || ""} onChange={change} /></label>
      <label>{t("gramPanchayat")}<input name="gram_panchayat" maxLength="100" value={form.gram_panchayat || ""} onChange={change} /></label>
      <label>{t("mandal")}<input name="mandal" maxLength="100" value={form.mandal || ""} onChange={change} /></label>
      <label>{t("phc")}<input name="phc" maxLength="120" value={form.phc || ""} onChange={change} placeholder={t("pf.phcDefault")} disabled={user.role === "HEALTH_WORKER"} /></label>
      <label className="span-2">{t("medicalHistory")}<textarea name="medical_history" rows="2" value={form.medical_history || ""} onChange={change} /></label>
      <label className="span-2">{t("previousScreening")}<textarea name="previous_screening_history" rows="2" value={form.previous_screening_history || ""} onChange={change} /></label>
      <label className="span-2">{t("co.previousReferral")}<textarea name="previous_referral_history" rows="2" value={form.previous_referral_history || ""} onChange={change} placeholder={t("co.previousReferralHint")} /></label>
      {!props.patient && !navigator.onLine && <p className="alert alert-warn span-2">{t("off.patientOfflineHint")}</p>}
      {notice && <p className="success-text span-2" role="status">{t(notice)}</p>}
      {error && <p className="error-text span-2" role="alert">{errorText()}</p>}
      <div className="form-actions span-2">
        {props.onCancel && <button type="button" className="btn btn-ghost" onClick={props.onCancel}>{t("cancel")}</button>}
        <button className="btn btn-primary" disabled={saving}>{saving ? t("saving") : t(props.submitKey || "save")}</button>
      </div>
    </form>
  );
}
export default PatientForm;
