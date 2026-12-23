import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { HOSPITALS } from "../services/labels";
import { useLang } from "../translations/LanguageContext";

// Stored in English; the label is translated
const SPECIALTIES = ["Oral Medicine", "Oral & Maxillofacial Surgery", "Surgical Oncology", "ENT"];

// Create-referral form used from the case review page and referrals page
function ReferralForm(props) {
  const { t, tv } = useLang();
  const [form, setForm] = useState({ hospital_name: HOSPITALS[0], specialty: "Oral Medicine", reason: "", priority: "MEDIUM", specialist_id: "", navigator_id: "", referral_date: new Date().toISOString().slice(0, 10) });
  const [specialists, setSpecialists] = useState([]);
  const [navigators, setNavigators] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(function () {
    api.get("/users/specialists").then(function (r) { setSpecialists(r.data); }).catch(function () {});
    api.get("/users/navigators").then(function (r) { setNavigators(r.data); }).catch(function () {});
  }, []);
  function change(e) { setForm(Object.assign({}, form, { [e.target.name]: e.target.value })); }

  async function save(e) {
    e.preventDefault();
    if (!form.reason.trim()) { setError("rf.errReason"); return; }
    setSaving(true); setError(null);
    try {
      const body = Object.assign({}, form, { patient_id: props.patientId, screening_id: props.screeningId });
      if (!body.specialist_id) delete body.specialist_id;
      if (!body.navigator_id) delete body.navigator_id;
      const res = await api.post("/referrals", body);
      props.onSaved(res.data);
    } catch (err) { setError(err); }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="form-grid">
      <label>{t("book.hospital")} *<select name="hospital_name" value={form.hospital_name} onChange={change}>{HOSPITALS.map(function (h) { return <option key={h}>{h}</option>; })}</select></label>
      <label>{t("rd.specialty")} *<select name="specialty" value={form.specialty} onChange={change}>{SPECIALTIES.map(function (s) { return <option key={s} value={s}>{tv("specialty", s)}</option>; })}</select></label>
      <label>{t("ref.specialist")}<select name="specialist_id" value={form.specialist_id} onChange={change}><option value="">{t("rf.assignLater")}</option>{specialists.map(function (s) { return <option key={s.id} value={s.id}>{s.full_name}</option>; })}</select></label>
      <label>{t("co.navigator")}<select name="navigator_id" value={form.navigator_id} onChange={change}><option value="">{t("co.navigatorLater")}</option>{navigators.map(function (n) { return <option key={n.id} value={n.id}>{n.full_name}{n.phc ? " · " + n.phc : ""}</option>; })}</select></label>
      <label>{t("rd.priority")} *<select name="priority" value={form.priority} onChange={change}>{["LOW", "MEDIUM", "HIGH", "URGENT"].map(function (p) { return <option key={p} value={p}>{tv("priority", p)}</option>; })}</select></label>
      <label>{t("rd.referralDate")}<input type="date" name="referral_date" value={form.referral_date} onChange={change} /></label>
      <label className="span-2">{t("ref.reason")} *<textarea name="reason" rows="3" value={form.reason} onChange={change} /></label>
      {error && <p className="error-text span-2" role="alert">{typeof error === "string" ? t(error) : errorMessage(error, t)}</p>}
      <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={props.onCancel}>{t("cancel")}</button><button className="btn btn-primary" disabled={saving}>{saving ? t("saving") : t("case.createReferral")}</button></div>
    </form>
  );
}
export default ReferralForm;
