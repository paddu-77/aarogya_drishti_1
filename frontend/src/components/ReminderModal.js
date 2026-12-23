import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import Modal from "./Modal";
import StatusBadge from "./StatusBadge";
import Icon from "./Icon";
import { formatDate, formatDateTime } from "../services/labels";
import "./ReminderModal.css";

export const REMINDER_CHANNELS = ["SMS", "PHONE_CALL", "IN_PERSON"];
// Roles allowed by /api/reminders
export const REMINDER_ROLES = ["NAVIGATOR", "MEDICAL_OFFICER", "HEALTH_WORKER"];

// Status pill for a stored reminder (RECORDED / SENT / FAILED)
export function ReminderStatus(props) {
  const { tv } = useLang();
  return <StatusBadge value={props.status === "RECORDED" ? "DONE" : props.status} label={tv("wf.remst", props.status)} />;
}

// List of reminders already sent for a patient / referral. FAILED entries show the provider note as stored.
export function ReminderList(props) {
  const { t, tv } = useLang();
  if (!props.reminders.length) return <p className="muted">{t("wf.rem.none")}</p>;
  return (
    <ul className="reminder-list">
      {props.reminders.map(function (r) {
        return (
          <li key={r.id}>
            <div className="reminder-row">
              <strong>{tv("wf.remch", r.channel)}</strong>
              <span className="muted">{tv("wf.lang", r.language)}</span>
              <ReminderStatus status={r.status} />
              <small className="muted">{formatDateTime(r.created_at)}{r.created_by_name ? " · " + r.created_by_name : ""}</small>
            </div>
            {r.status === "FAILED" && <p className="reminder-failed">{t("wf.rem.failedText")}{r.provider_note ? <><br /><small>{t("wf.rem.providerNote")}: {r.provider_note}</small></> : null}</p>}
          </li>
        );
      })}
    </ul>
  );
}

// "Send reminder" dialog: channel + language, preview of the exact text, then POST /reminders.
// props: patientId, appointmentId?, taskId?, referralId?, appointments? (open appointments the user may pick), name, onClose, onSent(reminder)
function ReminderModal(props) {
  const { t, tv, language } = useLang();
  const [channel, setChannel] = useState("PHONE_CALL");
  const [lang, setLang] = useState(language);
  const [appointmentId, setAppointmentId] = useState(props.appointmentId ? String(props.appointmentId) : props.appointments && props.appointments.length ? String(props.appointments[0].id) : "");
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(function () {
    setPreview(null); setPreviewError(null);
    const params = appointmentId ? { appointment_id: appointmentId, language: lang } : { patient_id: props.patientId, language: lang };
    api.get("/reminders/preview", { params: params }).then(function (r) { setPreview(r.data); }).catch(function (e) { setPreviewError(e); });
  }, [appointmentId, lang, props.patientId]);

  async function send(e) {
    e.preventDefault();
    setSending(true); setError(null);
    try {
      const body = { channel: channel, language: lang, task_id: props.taskId || undefined, referral_id: props.referralId || undefined };
      if (appointmentId) body.appointment_id = Number(appointmentId); else body.patient_id = props.patientId;
      const r = await api.post("/reminders", body);
      setResult(r.data);
      if (props.onSent) props.onSent(r.data);
    } catch (err) { setError(err); }
    setSending(false);
  }

  return (
    <Modal title={t("wf.rem.title", { name: props.name || "" })} onClose={props.onClose}>
      {result ? (
        <div>
          {result.status === "FAILED" ? (
            <div className="alert alert-warn" role="status"><Icon name="alert" size={18} /><p>{t("wf.rem.failedText")}{result.provider_note ? <><br /><small>{t("wf.rem.providerNote")}: {result.provider_note}</small></> : null}</p></div>
          ) : (
            <div className="alert alert-success" role="status"><Icon name="checkCircle" size={18} /><p>{result.status === "SENT" ? t("wf.rem.sentText") : t("wf.rem.recordedText")}</p></div>
          )}
          <div className="form-actions"><button type="button" className="btn btn-primary" onClick={props.onClose}>{t("close")}</button></div>
        </div>
      ) : (
        <form onSubmit={send}>
          <div className="form-grid">
            {props.appointments && (
              <label className="span-2">{t("wf.rem.about")}
                <select value={appointmentId} onChange={function (e) { setAppointmentId(e.target.value); }}>
                  <option value="">{t("wf.rem.general")}</option>
                  {props.appointments.map(function (a) { return <option key={a.id} value={a.id}>{t("wf.rem.apptOption", { date: formatDate(a.appointment_date), time: a.appointment_time, hospital: a.hospital_name })}</option>; })}
                </select>
              </label>
            )}
            <label>{t("wf.rem.channel")}
              <select value={channel} onChange={function (e) { setChannel(e.target.value); }}>
                {REMINDER_CHANNELS.map(function (c) { return <option key={c} value={c}>{tv("wf.remch", c)}</option>; })}
              </select>
            </label>
            <label>{t("wf.rem.language")}
              <select value={lang} onChange={function (e) { setLang(e.target.value); }}>
                <option value="en">{t("wf.lang.en")}</option><option value="te">{t("wf.lang.te")}</option>
              </select>
            </label>
          </div>
          <p className="muted reminder-help">{channel === "SMS" ? t("wf.rem.smsHelp") : t("wf.rem.personalHelp")}</p>
          <div className="reminder-preview" lang={lang}>
            <span>{t("wf.rem.preview")}</span>
            {preview && <p>{preview.message}</p>}
            {!preview && !previewError && <p className="muted">{t("loading")}</p>}
            {previewError && <p className="error-text">{errorMessage(previewError, t)}</p>}
          </div>
          <p className="muted reminder-help">{t("wf.rem.privacy")}</p>
          {error && <p className="error-text" role="alert">{errorMessage(error, t)}</p>}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={props.onClose}>{t("cancel")}</button>
            <button className="btn btn-primary" disabled={sending || !preview}><Icon name="bell" size={16} />{sending ? t("saving") : channel === "SMS" ? t("wf.rem.sendSms") : t("wf.rem.record")}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
export default ReminderModal;
