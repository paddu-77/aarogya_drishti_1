import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import VideoCall from "../components/VideoCall";
import { formatDate, formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./TelemedicinePage.css";

// Stored in English; the label is translated
const OUTCOMES = ["Biopsy advised", "Medical management", "Review after 2 weeks", "Refer for surgery", "No further action"];
const CALLABLE = ["CONFIRMED", "RESCHEDULED"];

// Staff telemedicine uses the patient's confirmed VIDEO appointment and shared Jitsi call component.
function TelemedicinePage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [appointments, setAppointments] = useState([]);
  const [consultations, setConsultations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [inCall, setInCall] = useState(false);
  const [connectedOnce, setConnectedOnce] = useState(false);
  const [notes, setNotes] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [outcome, setOutcome] = useState("");
  const [markDone, setMarkDone] = useState(true);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const errorText = !error ? "" : typeof error === "string" ? t(error) : errorMessage(error, t);
  const canWrite = user.role === "SPECIALIST" || user.role === "MEDICAL_OFFICER";

  function load() {
    api.get("/appointments", { params: { status: "REQUESTED,CONFIRMED,RESCHEDULED" } }).then(function (r) { setAppointments(r.data.filter(function (a) { return a.mode === "VIDEO"; })); }).catch(function (e) { setError(e); });
    api.get("/consultations").then(function (r) { setConsultations(r.data); }).catch(function () {});
  }
  useEffect(load, []);

  function select(a) {
    setSelected(a); setInCall(false); setConnectedOnce(false); setMessage(""); setError(null);
  }

  async function saveConsultation(e) {
    e.preventDefault();
    if (!connectedOnce) { setError("wf.vc.connectedRequired"); return; }
    if (!notes.trim() && !recommendation.trim() && !outcome.trim()) { setError("tele.errNotes"); return; }
    setError(null);
    try {
      await api.post("/consultations", { appointment_id: selected.id, patient_id: selected.patient_id, notes: notes, recommendation: recommendation, outcome: outcome, is_demo_call: false, mark_completed: markDone });
      setMessage("tele.saved"); setNotes(""); setRecommendation(""); setOutcome(""); setInCall(false); setSelected(null); load();
    } catch (err) { setError(err); }
  }

  const callable = selected && CALLABLE.includes(selected.status);

  return (
    <div>
      <div className="page-head"><div><h1>{t("telemedicine")}</h1><p>{t("tele.subtitle")}</p></div></div>
      {error && <p className="error-text" role="alert">{errorText}</p>}
      {message && <p className="success-text" role="status">{t(message)}</p>}

      <div className="tele-grid">
        <div className="card">
          <h3>{t("tele.requests")}</h3>
          {appointments.length === 0 && <p className="muted">{t("tele.noRequests")}</p>}
          {appointments.map(function (a) {
            return (
              <button key={a.id} className={"tele-item" + (selected && selected.id === a.id ? " picked" : "")} onClick={function () { select(a); }}>
                <strong>{a.full_name}</strong><span>{formatDate(a.appointment_date)} · {a.appointment_time} · {a.hospital_name}</span>
                <span>{t("ref.specialist")}: {a.specialist_name || t("ref.toBeAssigned")} <StatusBadge value={a.status} /></span>
              </button>
            );
          })}
        </div>

        <div className="card">
          {!selected && <p className="muted">{t("tele.selectRequest")}</p>}
          {selected && (
            <div>
              <h3>{selected.full_name} · {selected.patient_code}</h3>
              <p className="muted">{formatDate(selected.appointment_date)} {selected.appointment_time} · {selected.hospital_name} · {t("ref.specialist")}: {selected.specialist_name || "-"}</p>
              {!callable && <div className="alert alert-info"><Icon name="info" size={18} /><p>{t("wf.tele.confirmFirst")}</p></div>}
              {callable && !inCall && (
                <div className="tele-join">
                  <p className="muted">{t("wf.tele.joinHelp")}</p>
                  <button className="btn btn-primary" onClick={function () { setInCall(true); }}><Icon name="video" size={16} />{t("tele.join")}</button>
                </div>
              )}
              {callable && inCall && (
                <VideoCall key={selected.id} appointmentId={selected.id} onConnected={function () { setConnectedOnce(true); }} onLeave={function () { setInCall(false); }} />
              )}
              {connectedOnce && <p className="success-text">{t("wf.tele.connectedOnce")}</p>}
              {canWrite ? (
                <form onSubmit={saveConsultation} className="tele-notes">
                  <label className="field">{t("rd.consultNotes")}<textarea rows="3" maxLength="10000" value={notes} onChange={function (e) { setNotes(e.target.value); }} /></label>
                  <label className="field">{t("tele.recommendation")}<textarea rows="3" maxLength="5000" value={recommendation} onChange={function (e) { setRecommendation(e.target.value); }} /></label>
                  <label className="field">{t("tele.outcome")}<select value={outcome} onChange={function (e) { setOutcome(e.target.value); }}>
                    <option value="">--</option>{OUTCOMES.map(function (o) { return <option key={o} value={o}>{tv("outcome", o)}</option>; })}</select></label>
                  <label className="check-row"><input type="checkbox" checked={markDone} onChange={function (e) { setMarkDone(e.target.checked); }} /> {t("tele.markCompleted")}</label>
                  {!connectedOnce && <p className="muted tele-hint">{t("wf.vc.connectedRequired")}</p>}
                  <div className="form-actions"><button className="btn btn-primary" disabled={!connectedOnce}>{t("save")}</button></div>
                </form>
              ) : <p className="muted">{t("tele.onlyClinicians")}</p>}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <h3>{t("rd.consultHistory")}</h3>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t("date")}</th><th>{t("patientName")}</th><th>{t("ref.specialist")}</th><th>{t("notes")}</th><th>{t("tele.recommendation")}</th><th>{t("ref.outcome")}</th><th>{t("tele.type")}</th></tr></thead>
            <tbody>{consultations.map(function (c) { return <tr key={c.id}><td>{formatDateTime(c.created_at)}</td><td>{c.full_name}</td><td>{c.specialist_name}</td><td>{c.notes}</td><td>{c.recommendation}</td><td>{c.outcome ? tv("outcome", c.outcome) : ""}</td><td>{c.is_demo_call ? t("ref.demoCall") : t("tele.recorded")}</td></tr>; })}</tbody>
          </table>
          {consultations.length === 0 && <div className="empty">{t("noData")}</div>}
        </div>
      </div>
    </div>
  );
}
export default TelemedicinePage;
