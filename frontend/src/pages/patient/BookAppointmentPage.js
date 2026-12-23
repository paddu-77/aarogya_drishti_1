import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api, { errorMessage } from "../../services/api";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import Icon from "../../components/Icon";
import { PageHead, PageState, todayIso } from "./portalHelpers";

function addDays(iso, days) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

// Book an Appointment: the request is sent to the patient navigator for confirmation
function BookAppointmentPage() {
  const { t } = useLang();
  const navigate = useNavigate();
  const options = useFetch("/patient-portal/booking-options");
  const refs = useFetch("/patient-portal/referrals");
  const [form, setForm] = useState({ hospital_name: "", appointment_date: "", appointment_time: "", mode: "IN_PERSON", referral_id: "", notes: "" });
  const [slots, setSlots] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotError, setSlotError] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const today = todayIso();
  const maxDate = options.data ? addDays(today, options.data.booking_window_days) : "";

  useEffect(function () {
    setSlots(null); setSlotError(null);
    setForm(function (f) { return Object.assign({}, f, { appointment_time: "" }); });
    if (!form.hospital_name || !form.appointment_date) return;
    setSlotsLoading(true);
    api.get("/patient-portal/slots", { params: { hospital: form.hospital_name, date: form.appointment_date } })
      .then(function (r) { setSlots(r.data); })
      .catch(function (e) { setSlotError(e); })
      .finally(function () { setSlotsLoading(false); });
  }, [form.hospital_name, form.appointment_date]);

  function set(name, value) { setForm(function (f) { return Object.assign({}, f, { [name]: value }); }); }

  async function submit(e) {
    e.preventDefault();
    const errs = {};
    if (!form.hospital_name) errs.hospital_name = "book.errHospital";
    if (!form.appointment_date) errs.appointment_date = "book.errDate";
    else if (form.appointment_date < today || (maxDate && form.appointment_date > maxDate)) errs.appointment_date = "book.errDateRange";
    if (!form.appointment_time) errs.appointment_time = "book.errSlot";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      await api.post("/patient-portal/appointments", Object.assign({}, form, { referral_id: form.referral_id || undefined }));
      navigate("/patient/appointments", { state: { booked: true } });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  function fieldError(name) {
    if (!errors[name]) return null;
    return <span className="auth-field-error">{t(errors[name], { days: options.data ? options.data.booking_window_days : "" })}</span>;
  }

  const openRefs = refs.data ? refs.data.referrals.filter(function (r) { return r.status !== "CLOSED"; }) : [];

  return (
    <div>
      <PageHead title={t("pnav.book")} subtitle={t("book.subtitle")} />
      <PageState loading={options.loading} error={options.error} onRetry={options.reload}>
        <form className="card pp-form" onSubmit={submit} noValidate>
          <div className="pp-form-row">
            <label htmlFor="book-hospital">{t("book.hospital")} *
              <select id="book-hospital" value={form.hospital_name} className={errors.hospital_name ? "input-invalid" : ""}
                onChange={function (e) { set("hospital_name", e.target.value); }}>
                <option value="">{t("book.selectHospital")}</option>
                {options.data && options.data.hospitals.map(function (h) { return <option key={h} value={h}>{h}</option>; })}
              </select>
              {fieldError("hospital_name")}
            </label>
            <label htmlFor="book-date">{t("book.date")} *
              <input id="book-date" type="date" min={today} max={maxDate} value={form.appointment_date} className={errors.appointment_date ? "input-invalid" : ""}
                onChange={function (e) { set("appointment_date", e.target.value); }} />
              {fieldError("appointment_date")}
            </label>
          </div>

          <fieldset className="pp-fieldset">
            <legend>{t("book.time")} *</legend>
            {(!form.hospital_name || !form.appointment_date) && <p className="pp-muted-block">{t("book.pickFirst")}</p>}
            {slotsLoading && <div className="loading-state"><span className="spinner spinner-dark"></span>{t("book.loadingSlots")}</div>}
            {slotError && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(slotError, t)}</p></div>}
            {slots && slots.length === 0 && <div className="alert alert-warn"><Icon name="info" size={18} /><p>{t("book.noSlots")}</p></div>}
            {slots && slots.length > 0 && (
              <div className="pp-slots" role="radiogroup" aria-label={t("book.time")}>
                {slots.map(function (s) {
                  return <button type="button" key={s} role="radio" aria-checked={form.appointment_time === s} className={"pp-slot" + (form.appointment_time === s ? " on" : "")}
                    onClick={function () { set("appointment_time", s); }}>{s}</button>;
                })}
              </div>
            )}
            {fieldError("appointment_time")}
          </fieldset>

          <fieldset className="pp-fieldset">
            <legend>{t("book.mode")}</legend>
            <div className="pp-choice">
              {["IN_PERSON", "VIDEO"].map(function (m) {
                return (
                  <label key={m} className={form.mode === m ? "on" : ""}>
                    <input type="radio" name="mode" value={m} checked={form.mode === m} onChange={function () { set("mode", m); }} />
                    <Icon name={m === "VIDEO" ? "video" : "mapPin"} size={16} />{t("mode." + m)}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {openRefs.length > 0 && (
            <label htmlFor="book-referral">{t("book.relatedReferral")}
              <select id="book-referral" value={form.referral_id} onChange={function (e) { set("referral_id", e.target.value); }}>
                <option value="">{t("book.noReferral")}</option>
                {openRefs.map(function (r) { return <option key={r.id} value={r.id}>{r.hospital_name} · {r.specialty}</option>; })}
              </select>
            </label>
          )}

          <label htmlFor="book-notes">{t("book.notes")}
            <textarea id="book-notes" rows="3" maxLength={500} value={form.notes} placeholder={t("book.notesPlaceholder")}
              onChange={function (e) { set("notes", e.target.value); }} />
          </label>

          <p className="pp-note"><Icon name="info" size={16} />{t("book.confirmNote")}</p>
          {error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(error, t)}</p></div>}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={function () { navigate("/patient/appointments"); }}>{t("cancel")}</button>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <><span className="spinner"></span>{t("book.submitting")}</> : <><Icon name="check" size={18} />{t("book.submit")}</>}
            </button>
          </div>
        </form>
      </PageState>
    </div>
  );
}
export default BookAppointmentPage;
