import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import AppointmentForm from "../components/AppointmentForm";
import ReminderModal, { REMINDER_ROLES } from "../components/ReminderModal";
import { APPT_STATUSES, formatDate, formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./AppointmentsPage.css";

// Same codes as MISSED_REASONS in the backend appointmentController
const MISSED_REASONS = ["PATIENT_UNWELL", "NO_TRANSPORT", "COST", "DISTANCE", "WORK_OR_FAMILY", "FEAR_OR_ANXIETY", "FORGOT", "NOT_INFORMED", "HOSPITAL_CANCELLED", "OTHER"];

function AppointmentsPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [list, setList] = useState([]);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [rescheduling, setRescheduling] = useState(null);
  const [creating, setCreating] = useState(false);
  const [patients, setPatients] = useState([]);
  const [patientId, setPatientId] = useState("");
  const [missing, setMissing] = useState(null);
  const [missedForm, setMissedForm] = useState({ missed_reason: "", missed_note: "" });
  const [cancelling, setCancelling] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [modalError, setModalError] = useState(null);
  const [reminderFor, setReminderFor] = useState(null);
  const canRemind = REMINDER_ROLES.includes(user.role);
  const modalErrorText = !modalError ? "" : typeof modalError === "string" ? t(modalError) : errorMessage(modalError, t);

  function load() {
    api.get("/appointments", { params: { status: status || undefined } })
      .then(function (r) { setList(r.data); }).catch(function (e) { setError(e); });
  }
  useEffect(load, [status]);

  async function putStatus(a, body, okMessage) {
    setError(null); setMessage(null);
    try {
      await api.put("/appointments/" + a.id, body);
      setMessage(okMessage);
      load();
      return true;
    } catch (err) { return err; }
  }

  async function confirmOrAttend(a, newStatus) {
    const res = await putStatus(a, { status: newStatus }, newStatus === "COMPLETED" ? { key: "wf.appt.attendedMsg" } : { key: "appts.statusChanged", vars: { status: tv("st", newStatus) } });
    if (res !== true) setError(res);
  }

  async function saveMissed(e) {
    e.preventDefault();
    if (!missedForm.missed_reason) { setModalError("err.MISSED_REASON_REQUIRED"); return; }
    const res = await putStatus(missing, { status: "MISSED", missed_reason: missedForm.missed_reason, missed_note: missedForm.missed_note.trim() || undefined }, { key: "appts.missedTask", vars: { status: tv("st", "MISSED") } });
    if (res === true) setMissing(null); else setModalError(res);
  }

  async function saveCancel(e) {
    e.preventDefault();
    if (!cancelReason.trim()) { setModalError("err.CANCEL_REASON_REQUIRED"); return; }
    const res = await putStatus(cancelling, { status: "CANCELLED", cancel_reason: cancelReason.trim() }, { key: "appts.statusChanged", vars: { status: tv("st", "CANCELLED") } });
    if (res === true) setCancelling(null); else setModalError(res);
  }

  function openMissed(a) { setModalError(null); setMissedForm({ missed_reason: "", missed_note: "" }); setMissing(a); }
  function openCancel(a) { setModalError(null); setCancelReason(""); setCancelling(a); }

  function openCreate() {
    api.get("/patients").then(function (r) { setPatients(r.data); }).catch(function () {});
    setPatientId(""); setCreating(true);
  }

  const shown = list.filter(function (a) { return !search || (a.full_name + a.patient_code + a.hospital_name).toLowerCase().includes(search.toLowerCase()); });
  const open = function (a) { return ["REQUESTED", "CONFIRMED", "RESCHEDULED"].includes(a.status); };

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("appointments")}</h1><p>{t("appts.count", { n: shown.length })}</p></div>
        <button className="btn btn-primary" onClick={openCreate}><Icon name="plus" size={16} />{t("rd.requestAppt")}</button>
      </div>
      <div className="status-chips">
        <button className={"chip" + (status === "" ? " chip-on" : "")} onClick={function () { setStatus(""); }}>{t("all")}</button>
        {APPT_STATUSES.map(function (s) { return <button key={s} className={"chip" + (status === s ? " chip-on" : "")} onClick={function () { setStatus(s); }}>{tv("st", s)}</button>; })}
      </div>
      <div className="toolbar"><input placeholder={t("appts.searchHint")} value={search} onChange={function (e) { setSearch(e.target.value); }} /></div>
      {error && <p className="error-text" role="alert">{errorMessage(error, t)}</p>}
      {message && <p className="success-text" role="status">{t(message.key, message.vars)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("date")}</th><th>{t("time")}</th><th>{t("patientName")}</th><th>{t("book.hospital")}</th><th>{t("ref.specialist")}</th><th>{t("book.mode")}</th><th>{t("status")}</th><th>{t("wf.appt.attendance")}</th><th>{t("actions")}</th></tr></thead>
          <tbody>
            {shown.map(function (a) {
              return (
                <tr key={a.id}>
                  <td>{formatDate(a.appointment_date)}</td><td>{a.appointment_time}</td><td><strong>{a.full_name}</strong><br /><small className="muted">{a.patient_code} · {a.mobile}</small></td>
                  <td>{a.hospital_name}{a.referral_id && <><br /><Link to={"/referrals/" + a.referral_id}><small>{t("rd.title", { id: a.referral_id })}</small></Link></>}</td>
                  <td>{a.specialist_name || "-"}</td><td>{tv("mode", a.mode)}</td><td><StatusBadge value={a.status} /></td>
                  <td className="appt-attendance">
                    {a.status === "MISSED" && <div>{t("wf.appt.missedReason")}: <strong>{a.missed_reason ? tv("wf.missed", a.missed_reason) : t("wf.appt.noReason")}</strong>{a.missed_note && <><br /><small>{a.missed_note}</small></>}</div>}
                    {a.status === "CANCELLED" && a.cancel_reason && <div>{t("wf.appt.cancelReason")}: {a.cancel_reason}</div>}
                    {a.attendance_marked_at && <div><small className="muted">{t("wf.appt.markedAt", { time: formatDateTime(a.attendance_marked_at) })}</small></div>}
                  </td>
                  <td className="row-actions">
                    {a.status === "REQUESTED" && <button className="btn btn-primary btn-sm" onClick={function () { confirmOrAttend(a, "CONFIRMED"); }}>{t("appts.confirm")}</button>}
                    {open(a) && <button className="btn btn-ghost btn-sm" onClick={function () { setRescheduling(a); }}>{t("appts.reschedule")}</button>}
                    {open(a) && <button className="btn btn-outline btn-sm" onClick={function () { confirmOrAttend(a, "COMPLETED"); }}><Icon name="check" size={14} />{t("wf.appt.attended")}</button>}
                    {open(a) && <button className="btn btn-ghost btn-sm" onClick={function () { openMissed(a); }}>{t("appts.markMissed")}</button>}
                    {open(a) && canRemind && <button className="btn btn-ghost btn-sm" onClick={function () { setReminderFor(a); }}><Icon name="bell" size={14} />{t("wf.appt.reminder")}</button>}
                    {open(a) && <button className="btn btn-danger btn-sm" onClick={function () { openCancel(a); }}>{t("cancel")}</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && <div className="empty">{t("noData")}</div>}
      </div>
      {rescheduling && (
        <Modal title={t("appts.rescheduleTitle", { name: rescheduling.full_name })} wide onClose={function () { setRescheduling(null); }}>
          <AppointmentForm appointment={rescheduling} onCancel={function () { setRescheduling(null); }} onSaved={function () { setRescheduling(null); setMessage({ key: "appts.rescheduled" }); load(); }} />
        </Modal>
      )}
      {missing && (
        <Modal title={t("wf.appt.missedTitle", { name: missing.full_name })} onClose={function () { setMissing(null); }}>
          <form onSubmit={saveMissed}>
            <p className="muted">{t("wf.appt.missedHelp", { date: formatDate(missing.appointment_date), time: missing.appointment_time })}</p>
            <label className="field">{t("wf.appt.missedReason")} *
              <select value={missedForm.missed_reason} onChange={function (e) { setMissedForm(Object.assign({}, missedForm, { missed_reason: e.target.value })); }}>
                <option value="">--</option>
                {MISSED_REASONS.map(function (m) { return <option key={m} value={m}>{tv("wf.missed", m)}</option>; })}
              </select>
            </label>
            <label className="field">{t("wf.appt.missedNote")}<textarea rows="2" value={missedForm.missed_note} onChange={function (e) { setMissedForm(Object.assign({}, missedForm, { missed_note: e.target.value })); }} /></label>
            {modalError && <p className="error-text" role="alert">{modalErrorText}</p>}
            <div className="form-actions"><button type="button" className="btn btn-ghost" onClick={function () { setMissing(null); }}>{t("cancel")}</button><button className="btn btn-primary">{t("wf.appt.saveMissed")}</button></div>
          </form>
        </Modal>
      )}
      {cancelling && (
        <Modal title={t("wf.appt.cancelTitle", { name: cancelling.full_name })} onClose={function () { setCancelling(null); }}>
          <form onSubmit={saveCancel}>
            <p className="muted">{t("wf.appt.cancelHelp", { date: formatDate(cancelling.appointment_date), time: cancelling.appointment_time })}</p>
            <label className="field">{t("wf.appt.cancelReason")} *<textarea rows="3" maxLength={500} value={cancelReason} onChange={function (e) { setCancelReason(e.target.value); }} /></label>
            {modalError && <p className="error-text" role="alert">{modalErrorText}</p>}
            <div className="form-actions"><button type="button" className="btn btn-ghost" onClick={function () { setCancelling(null); }}>{t("wf.appt.keep")}</button><button className="btn btn-danger">{t("wf.appt.confirmCancel")}</button></div>
          </form>
        </Modal>
      )}
      {reminderFor && (
        <ReminderModal patientId={reminderFor.patient_id} appointmentId={reminderFor.id} referralId={reminderFor.referral_id} name={reminderFor.full_name}
          onClose={function () { setReminderFor(null); }} onSent={function () { setMessage({ key: "wf.rem.logged" }); }} />
      )}
      {creating && (
        <Modal title={t("rd.requestAppt")} wide onClose={function () { setCreating(false); }}>
          <label className="field">{t("selectPatient")} *
            <select value={patientId} onChange={function (e) { setPatientId(e.target.value); }}><option value="">--</option>{patients.map(function (p) { return <option key={p.id} value={p.id}>{p.patient_code} – {p.full_name}</option>; })}</select>
          </label>
          {patientId ? <AppointmentForm patientId={patientId} onCancel={function () { setCreating(false); }} onSaved={function () { setCreating(false); setMessage({ key: "rd.apptRequested" }); load(); }} /> : <p className="muted">{t("choosePatientFirst")}</p>}
        </Modal>
      )}
    </div>
  );
}
export default AppointmentsPage;
