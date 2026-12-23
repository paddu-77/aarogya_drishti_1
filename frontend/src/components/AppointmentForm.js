import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { HOSPITALS } from "../services/labels";
import { useLang } from "../translations/LanguageContext";
import "./AppointmentForm.css";

// Request a new appointment OR reschedule an existing one (props.appointment)
function AppointmentForm(props) {
  const { t } = useLang();
  const existing = props.appointment;
  const [hospital, setHospital] = useState(existing ? existing.hospital_name : props.hospital || HOSPITALS[0]);
  const [date, setDate] = useState(existing ? String(existing.appointment_date).slice(0, 10) : "");
  const [time, setTime] = useState("");
  const [mode, setMode] = useState("IN_PERSON");
  const [notes, setNotes] = useState("");
  const [slots, setSlots] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  // Reload free slots whenever hospital or date changes
  useEffect(function () {
    setTime("");
    if (!date) { setSlots([]); return; }
    api.get("/appointments/slots", { params: { hospital: hospital, date: date } })
      .then(function (r) { setSlots(r.data); }).catch(function (e) { setError(e); });
  }, [hospital, date]);

  async function save(e) {
    e.preventDefault();
    if (!date || !time) { setError("af.errDateSlot"); return; }
    if (date < today) { setError("af.errPast"); return; }
    setSaving(true); setError(null);
    try {
      if (existing) await api.put("/appointments/" + existing.id, { appointment_date: date, appointment_time: time });
      else await api.post("/appointments", { patient_id: props.patientId, referral_id: props.referralId || null, specialist_id: props.specialistId || null, hospital_name: hospital, appointment_date: date, appointment_time: time, mode: mode, notes: notes });
      props.onSaved();
    } catch (err) { setError(err); }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="form-grid">
      <label>{t("book.hospital")}<select value={hospital} disabled={!!existing} onChange={function (e) { setHospital(e.target.value); }}>{HOSPITALS.map(function (h) { return <option key={h}>{h}</option>; })}</select></label>
      <label>{t("date")} *<input type="date" min={today} value={date} onChange={function (e) { setDate(e.target.value); }} /></label>
      {!existing && <label>{t("book.mode")}<select value={mode} onChange={function (e) { setMode(e.target.value); }}><option value="IN_PERSON">{t("mode.IN_PERSON")}</option><option value="VIDEO">{t("mode.VIDEO")}</option></select></label>}
      {!existing && <label>{t("notes")}<input value={notes} onChange={function (e) { setNotes(e.target.value); }} /></label>}
      <div className="span-2">
        <p className="slot-title">{t("af.availableSlots")}</p>
        {!date && <p className="muted">{t("af.pickDate")}</p>}
        {date && slots.length === 0 && <p className="muted">{t("book.noSlots")}</p>}
        <div className="slot-list">
          {slots.map(function (s) { return <button type="button" key={s} className={"slot" + (time === s ? " chosen" : "")} onClick={function () { setTime(s); }}>{s}</button>; })}
        </div>
      </div>
      {error && <p className="error-text span-2" role="alert">{typeof error === "string" ? t(error) : errorMessage(error, t)}</p>}
      <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={props.onCancel}>{t("cancel")}</button><button className="btn btn-primary" disabled={saving}>{saving ? t("saving") : existing ? t("appts.reschedule") : t("rd.requestAppt")}</button></div>
    </form>
  );
}
export default AppointmentForm;
