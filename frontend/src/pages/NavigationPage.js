import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatCard from "../components/StatCard";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import ReminderModal from "../components/ReminderModal";
import { formatDate, formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./NavigationPage.css";

const TASK_TYPES = ["CONTACT", "TRANSPORT", "REMINDER", "INVESTIGATION", "TREATMENT_LINKAGE"];
const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "UNREACHABLE", "LOST_CONTACT"];
const ATTEMPT_CHANNELS = ["PHONE", "HOME_VISIT", "SMS"];
const ATTEMPT_OUTCOMES = ["REACHED", "NO_ANSWER", "WRONG_NUMBER", "SWITCHED_OFF", "REFUSED", "RESCHEDULED"];
// Tab -> ?queue= value of GET /api/navigation ("active" lists everything and keeps OPEN / IN_PROGRESS)
const QUEUES = { mine: "mine", unassigned: "unassigned", overdue: "overdue", escalated: "escalated", lost: "lost", active: undefined };

function PathwayList(props) {
  const { t } = useLang();
  return (
    <div className="pathway-box">
      <h4>{props.title} <span className="pathway-count">{props.rows.length}</span></h4>
      {props.rows.length === 0 ? <p className="muted">{t("noData")}</p> : <ul>{props.rows.map(props.render)}</ul>}
    </div>
  );
}

// Patient Navigator workspace: work queues, care pathway gaps, contact attempts, reminders and escalation
function NavigationPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const isNavigator = user.role === "NAVIGATOR";
  const [tab, setTab] = useState(isNavigator ? "mine" : "active");
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [queues, setQueues] = useState(null);
  const [appointments, setAppointments] = useState([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const errorText = !error ? "" : typeof error === "string" ? t(error) : errorMessage(error, t);
  const [creating, setCreating] = useState(false);
  const [patients, setPatients] = useState([]);
  const [newTask, setNewTask] = useState({ patient_id: "", task_type: "CONTACT", due_date: "", notes: "" });
  const [noteFor, setNoteFor] = useState(null);
  const [noteText, setNoteText] = useState("");
  const [attemptFor, setAttemptFor] = useState(null);
  const [attemptForm, setAttemptForm] = useState({ channel: "PHONE", outcome: "", notes: "" });
  const [escalateFor, setEscalateFor] = useState(null);
  const [escalateNote, setEscalateNote] = useState("");
  const [modalError, setModalError] = useState(null);
  const modalErrorText = !modalError ? "" : typeof modalError === "string" ? t(modalError) : errorMessage(modalError, t);
  const [reminderFor, setReminderFor] = useState(null);
  const [history, setHistory] = useState({});
  const [myPatients, setMyPatients] = useState([]);
  const [patientHistory, setPatientHistory] = useState(null);
  const [followupFor, setFollowupFor] = useState(null);
  const [followupDate, setFollowupDate] = useState("");

  function loadTasks() {
    setLoading(true);
    const req = tab === "patients"
      ? api.get("/navigation/patients").then(function (r) { setMyPatients(r.data); })
      : api.get("/navigation", { params: { queue: QUEUES[tab] } }).then(function (r) { setTasks(r.data); });
    req.catch(function (e) { setError(e); }).finally(function () { setLoading(false); });
  }

  function openPatientHistory(p) {
    setModalError(null);
    setPatientHistory({ patient: p, data: null });
    api.get("/navigation/patients/" + p.id + "/history")
      .then(function (r) { setPatientHistory({ patient: p, data: r.data }); })
      .catch(function (e) { setModalError(e); });
  }

  async function saveFollowup(e) {
    e.preventDefault();
    if (!followupDate) { setModalError("err.INVALID_FOLLOWUP_DATE"); return; }
    setModalError(null);
    try {
      await api.put("/navigation/" + followupFor.id, { due_date: followupDate });
      setMessage("co.followupSaved"); setFollowupFor(null); load();
    } catch (err) { setModalError(err); }
  }
  function loadOverview() {
    api.get("/navigation/queues").then(function (r) { setQueues(r.data); }).catch(function (e) { setError(e); });
    api.get("/appointments").then(function (r) { setAppointments(r.data); }).catch(function () {});
  }
  function load() { loadTasks(); loadOverview(); }
  useEffect(loadTasks, [tab]);
  useEffect(loadOverview, []);

  async function update(task, body, textKey) {
    setError(null); setMessage("");
    try { await api.put("/navigation/" + task.id, body); setMessage(textKey); load(); } catch (err) { setError(err); }
  }

  async function claim(task) {
    setError(null); setMessage("");
    try { await api.post("/navigation/" + task.id + "/claim"); setMessage("wf.nav.claimed"); load(); } catch (err) { setError(err); }
  }

  function loadAttempts(taskId) {
    api.get("/navigation/" + taskId + "/attempts")
      .then(function (r) { setHistory(function (h) { return Object.assign({}, h, { [taskId]: r.data }); }); })
      .catch(function (e) { setError(e); setHistory(function (h) { const c = Object.assign({}, h); delete c[taskId]; return c; }); });
  }
  function toggleHistory(task) {
    if (history[task.id]) { const c = Object.assign({}, history); delete c[task.id]; setHistory(c); return; }
    setHistory(Object.assign({}, history, { [task.id]: "loading" }));
    loadAttempts(task.id);
  }

  async function saveAttempt(e) {
    e.preventDefault();
    if (!attemptForm.outcome) { setModalError("err.INVALID_ATTEMPT"); return; }
    setModalError(null);
    try {
      const r = await api.post("/navigation/" + attemptFor.id + "/attempts", { channel: attemptForm.channel, outcome: attemptForm.outcome, notes: attemptForm.notes.trim() || undefined });
      setMessage(r.data.status === "LOST_CONTACT" && attemptFor.status !== "LOST_CONTACT" ? "wf.nav.nowLost" : "nav.attemptRecorded");
      if (history[attemptFor.id]) loadAttempts(attemptFor.id);
      setAttemptFor(null); load();
    } catch (err) { setModalError(err); }
  }

  async function saveEscalation(e) {
    e.preventDefault();
    if (!escalateNote.trim()) { setModalError("err.NOTE_REQUIRED"); return; }
    setModalError(null);
    try {
      await api.post("/navigation/" + escalateFor.id + "/escalate", { note: escalateNote.trim() });
      setMessage("wf.nav.escalatedMsg"); setEscalateFor(null); load();
    } catch (err) { setModalError(err); }
  }

  async function createTask(e) {
    e.preventDefault();
    if (!newTask.patient_id) { setError("selectPatient"); return; }
    try { await api.post("/navigation", newTask); setCreating(false); setMessage("nav.taskCreated"); load(); } catch (err) { setError(err); }
  }

  function openCreate() {
    api.get("/patients").then(function (r) { setPatients(r.data); }).catch(function () {});
    setError(null); setNewTask({ patient_id: "", task_type: "CONTACT", due_date: "", notes: "" }); setCreating(true);
  }
  function openAttempt(x) { setModalError(null); setAttemptForm({ channel: "PHONE", outcome: "", notes: "" }); setAttemptFor(x); }
  function openEscalate(x) { setModalError(null); setEscalateNote(""); setEscalateFor(x); }

  const today = new Date().toISOString().slice(0, 10);
  const shown = tasks.filter(function (x) {
    if (typeFilter && x.task_type !== typeFilter) return false;
    if (tab === "active" && !["OPEN", "IN_PROGRESS"].includes(x.status)) return false;
    if (statusFilter) return x.status === statusFilter;
    return tab === "lost" || x.status !== "DONE";
  });
  const upcoming = appointments.filter(function (a) { return ["REQUESTED", "CONFIRMED", "RESCHEDULED"].includes(a.status) && String(a.appointment_date).slice(0, 10) >= today; });
  const q = queues || { pending_assessment: [], pending_investigation: [], overdue_referrals: [], missed_appointments: [], lost_contact: [], treatment_not_started: [] };
  const tabs = (isNavigator ? ["mine"] : []).concat(["patients", "unassigned", "overdue", "escalated", "lost", "active"]);

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("navigation")}</h1><p>{t("nav.subtitle")}</p></div>
        <button className="btn btn-primary" onClick={openCreate}><Icon name="plus" size={16} />{t("nav.newTask")}</button>
      </div>
      <div className="grid-stats">
        <StatCard icon="referral" tone="amber" label={t("wf.path.pendingAssessment")} value={queues ? q.pending_assessment.length : undefined} to="/referrals" />
        <StatCard icon="alert" tone="red" label={t("wf.path.overdueReferrals")} value={queues ? q.overdue_referrals.length : undefined} />
        <StatCard icon="x" tone="red" label={t("dist.missedAppts")} value={queues ? q.missed_appointments.length : undefined} to="/appointments" />
        <StatCard icon="phone" tone="blue" label={t("wf.path.lostContact")} value={queues ? q.lost_contact.length : undefined} />
      </div>
      {error && !creating && <p className="error-text" role="alert">{errorText}</p>}
      {message && <p className="success-text" role="status">{t(message)}</p>}

      <div className="tabs" role="tablist">
        {tabs.map(function (k) { return <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={function () { setTab(k); setStatusFilter(""); }}>{k === "patients" ? t("co.tabPatients") : t("wf.nav.tab." + k)}</button>; })}
      </div>
      {tab !== "patients" && (
        <div className="toolbar">
          <select value={statusFilter} onChange={function (e) { setStatusFilter(e.target.value); }}><option value="">{t("status")}: {t("wf.nav.notDone")}</option>{TASK_STATUSES.map(function (s) { return <option key={s} value={s}>{tv("st", s)}</option>; })}</select>
          <select value={typeFilter} onChange={function (e) { setTypeFilter(e.target.value); }}><option value="">{t("nav.taskType")}: {t("all")}</option>{TASK_TYPES.map(function (s) { return <option key={s} value={s}>{tv("task", s)}</option>; })}</select>
        </div>
      )}
      <p className="muted nav-tab-help">{tab === "patients" ? t(isNavigator ? "co.patientsHelp" : "co.patientsHelpMo") : t("wf.nav.tabHelp." + tab)}</p>
      {loading && <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>}
      {tab === "patients" && !loading && (
        <div className="task-grid">
          {myPatients.map(function (p) {
            return (
              <div key={p.id} className={"card task-card" + (p.has_overdue ? " overdue" : "") + (p.lost_contact ? " lost" : "")}>
                <div className="task-top">
                  <span className="badge badge-blue">{t("co.openTasks")}: {p.open_tasks}</span>
                  <div className="task-badges">
                    {p.has_overdue && <span className="badge badge-red">{t("wf.overdue")}</span>}
                    {p.lost_contact && <span className="badge badge-red">{t("co.lostContact")}</span>}
                  </div>
                </div>
                <h4><Link to={"/patients/" + p.id}>{p.full_name}</Link></h4>
                <p className="muted">{p.patient_code} · {p.village} · <a href={"tel:" + p.mobile}><Icon name="phone" size={13} /> {p.mobile}</a></p>
                <p>{t("co.nextFollowup")}: {p.next_followup ? formatDate(p.next_followup) : "-"}</p>
                <p>{t("co.nextAppointment")}: {p.next_appointment ? formatDate(p.next_appointment) : "-"}</p>
                {p.latest_referral && <p>{t("co.latestReferral")}: <Link to={"/referrals/" + p.latest_referral.id}>{p.latest_referral.hospital_name}</Link> <StatusBadge value={p.latest_referral.status} /></p>}
                <div className="row-actions">
                  <button className="btn btn-outline btn-sm" onClick={function () { openPatientHistory(p); }}><Icon name="clock" size={14} />{t("co.viewHistory")}</button>
                </div>
              </div>
            );
          })}
          {myPatients.length === 0 && <div className="card empty">{t("noData")}</div>}
        </div>
      )}
      <div className="task-grid" hidden={tab === "patients"}>
        {!loading && shown.map(function (x) {
          const done = x.status === "DONE";
          const hist = history[x.id];
          return (
            <div key={x.id} className={"card task-card" + (x.is_overdue ? " overdue" : "") + (x.status === "LOST_CONTACT" ? " lost" : "")}>
              <div className="task-top">
                <StatusBadge value={x.task_type} label={tv("task", x.task_type)} />
                <div className="task-badges">
                  {x.is_overdue && <span className="badge badge-red">{t("wf.overdue")}</span>}
                  {x.escalated_at && !done && <span className="badge badge-amber">{t("wf.escalated")}</span>}
                  {x.status === "LOST_CONTACT" ? <span className="badge badge-red">{tv("st", x.status)}</span> : <StatusBadge value={x.status} />}
                </div>
              </div>
              <h4><Link to={"/patients/" + x.patient_id}>{x.full_name}</Link></h4>
              <p className="muted">{x.patient_code} · {x.village} · <a href={"tel:" + x.mobile}><Icon name="phone" size={13} /> {x.mobile}</a></p>
              {x.hospital_name && <p>{t("rd.referral")}: <Link to={"/referrals/" + x.referral_id}>{x.hospital_name}</Link>{x.referral_status && <> <StatusBadge value={x.referral_status} /></>}</p>}
              <p>{t("nav.due")}: {formatDate(x.due_date)} · {t("nav.attempts")}: {x.contact_attempts}</p>
              <p className="muted">{x.navigator_name ? t("wf.nav.assignedTo", { name: x.navigator_name }) : t("wf.nav.unassigned")}</p>
              {x.missed_reason && <p className="task-flag">{t("wf.appt.missedReason")}: <strong>{tv("wf.missed", x.missed_reason)}</strong></p>}
              {x.last_attempt && <p className="muted">{t("wf.nav.lastAttempt", { outcome: tv("wf.out", x.last_attempt.outcome), channel: tv("wf.ch", x.last_attempt.channel), time: formatDateTime(x.last_attempt.created_at) })}</p>}
              {x.escalated_at && <p className="task-flag">{t("wf.rd.escalatedOn", { time: formatDateTime(x.escalated_at) })}: {x.escalation_note}</p>}
              {x.status === "LOST_CONTACT" && <p className="task-flag">{t("wf.nav.lostText", { time: formatDateTime(x.lost_contact_at) })}</p>}
              {x.notes && <p className="task-notes">{x.notes}</p>}
              <div className="transport-row">
                <label className="check-row"><input type="checkbox" checked={!!x.transport_required} disabled={done} onChange={function (e) { update(x, e.target.checked ? { transport_required: true } : { transport_required: false, transport_arranged: false }, "wf.nav.transportSaved"); }} />{t("wf.nav.transportRequired")}</label>
                <label className="check-row"><input type="checkbox" checked={!!x.transport_arranged} disabled={done || !x.transport_required} onChange={function (e) { update(x, { transport_arranged: e.target.checked }, "wf.nav.transportSaved"); }} />{t("wf.nav.transportArranged")}</label>
              </div>
              {!done && (
                <div className="row-actions">
                  {isNavigator && !x.navigator_id && <button className="btn btn-primary btn-sm" onClick={function () { claim(x); }}>{t("wf.nav.claim")}</button>}
                  <button className="btn btn-outline btn-sm" onClick={function () { openAttempt(x); }}><Icon name="phone" size={14} />{t("wf.nav.logContact")}</button>
                  <button className="btn btn-ghost btn-sm" onClick={function () { setReminderFor(x); }}><Icon name="bell" size={14} />{t("wf.appt.reminder")}</button>
                  <button className="btn btn-ghost btn-sm" onClick={function () { setModalError(null); setFollowupDate(x.due_date ? String(x.due_date).slice(0, 10) : ""); setFollowupFor(x); }}><Icon name="calendar" size={14} />{t("co.setFollowup")}</button>
                  <button className="btn btn-ghost btn-sm" onClick={function () { setNoteFor(x); setNoteText(x.notes || ""); }}>{t("notes")}</button>
                  <button className="btn btn-danger btn-sm" onClick={function () { openEscalate(x); }}>{t("wf.escalate")}</button>
                  <button className="btn btn-primary btn-sm" onClick={function () { update(x, { status: "DONE" }, "nav.taskDone"); }}><Icon name="check" size={14} />{t("st.DONE")}</button>
                </div>
              )}
              <button type="button" className="link-btn history-toggle" aria-expanded={!!hist} onClick={function () { toggleHistory(x); }}>{hist ? t("wf.nav.hideHistory") : t("wf.nav.showHistory")}</button>
              {hist === "loading" && <p className="muted">{t("loading")}</p>}
              {Array.isArray(hist) && (
                <ul className="attempt-list">
                  {hist.length === 0 && <li className="muted">{t("wf.nav.noAttempts")}</li>}
                  {hist.map(function (h) {
                    return <li key={h.id}><strong>{tv("wf.out", h.outcome)}</strong> · {tv("wf.ch", h.channel)}<br /><small className="muted">{formatDateTime(h.created_at)} · {h.attempted_by_name || "-"}</small>{h.notes && <p>{h.notes}</p>}</li>;
                  })}
                </ul>
              )}
            </div>
          );
        })}
        {!loading && shown.length === 0 && <div className="card empty">{t("noData")}</div>}
      </div>

      <div className="card">
        <h3>{t("wf.path.title")}</h3>
        <p className="muted">{t("wf.path.help")}</p>
        <div className="pathway-grid">
          <PathwayList title={t("wf.path.pendingAssessment")} rows={q.pending_assessment} render={function (r) {
            return <li key={r.id}><Link to={"/referrals/" + r.id}>{r.full_name}</Link> · {r.hospital_name}<br /><small>{t("wf.rd.dueBy")}: {formatDate(r.due_by)} · {tv("priority", r.priority)}</small> <StatusBadge value={r.status} />{String(r.due_by).slice(0, 10) < today && <> <span className="badge badge-red">{t("wf.overdue")}</span></>}</li>;
          }} />
          <PathwayList title={t("wf.path.pendingInvestigation")} rows={q.pending_investigation} render={function (i) {
            return <li key={i.id}><Link to={"/patients/" + i.patient_id}>{i.full_name}</Link> · {tv("inv", i.investigation_type)}<br /><small>{t("diag.updated", { date: formatDate(i.updated_at) })}</small> <StatusBadge value={i.status} /></li>;
          }} />
          <PathwayList title={t("wf.path.overdueReferrals")} rows={q.overdue_referrals} render={function (r) {
            return <li key={r.id}><Link to={"/referrals/" + r.id}>{r.full_name}</Link> · {r.hospital_name}<br /><small>{t("wf.rd.dueBy")}: {formatDate(r.due_by)} · {tv("priority", r.priority)}</small>{r.escalated_at && <> <span className="badge badge-amber">{t("wf.escalated")}</span></>}</li>;
          }} />
          <PathwayList title={t("dist.missedAppts")} rows={q.missed_appointments} render={function (a) {
            return <li key={a.id}><Link to={"/patients/" + a.patient_id}>{a.full_name}</Link> · {formatDate(a.appointment_date)} · {a.hospital_name}<br /><small>{t("wf.appt.missedReason")}: {a.missed_reason ? tv("wf.missed", a.missed_reason) : t("wf.appt.noReason")}</small></li>;
          }} />
          <PathwayList title={t("wf.path.lostContact")} rows={q.lost_contact} render={function (x) {
            return <li key={x.id}><Link to={"/patients/" + x.patient_id}>{x.full_name}</Link> · {x.patient_code}<br /><small>{formatDateTime(x.lost_contact_at)} · {t("nav.attempts")}: {x.contact_attempts}</small></li>;
          }} />
          <PathwayList title={t("wf.path.treatmentNotStarted")} rows={q.treatment_not_started} render={function (d) {
            return <li key={d.patient_id}><Link to={"/patients/" + d.patient_id}>{d.full_name}</Link> · {d.patient_code}<br /><small>{tv("dxcat", d.category)} · {formatDate(d.created_at)}</small></li>;
          }} />
        </div>
      </div>

      <div className="card">
        <h3>{t("upcomingAppointments")}</h3>
        {upcoming.slice(0, 8).map(function (a) { return <p key={a.id} className="list-row">{formatDate(a.appointment_date)} {a.appointment_time} · <strong>{a.full_name}</strong> · {a.hospital_name} <StatusBadge value={a.status} /></p>; })}
        {upcoming.length === 0 && <p className="muted">{t("noData")}</p>}
      </div>

      {creating && (
        <Modal title={t("nav.newTask")} onClose={function () { setCreating(false); }}>
          <form className="form-grid" onSubmit={createTask}>
            <label className="span-2">{t("rd.patient")} *<select value={newTask.patient_id} onChange={function (e) { setNewTask(Object.assign({}, newTask, { patient_id: e.target.value })); }}><option value="">--</option>{patients.map(function (p) { return <option key={p.id} value={p.id}>{p.patient_code} – {p.full_name}</option>; })}</select></label>
            <label>{t("nav.taskType")}<select value={newTask.task_type} onChange={function (e) { setNewTask(Object.assign({}, newTask, { task_type: e.target.value })); }}>{TASK_TYPES.map(function (s) { return <option key={s} value={s}>{tv("task", s)}</option>; })}</select></label>
            <label>{t("nav.dueDate")}<input type="date" value={newTask.due_date} onChange={function (e) { setNewTask(Object.assign({}, newTask, { due_date: e.target.value })); }} /></label>
            <label className="span-2">{t("notes")}<textarea rows="2" value={newTask.notes} onChange={function (e) { setNewTask(Object.assign({}, newTask, { notes: e.target.value })); }} placeholder={t("nav.notesPlaceholder")} /></label>
            {error && <p className="error-text span-2" role="alert">{errorText}</p>}
            <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={function () { setCreating(false); }}>{t("cancel")}</button><button className="btn btn-primary">{t("save")}</button></div>
          </form>
        </Modal>
      )}
      {noteFor && (
        <Modal title={t("nav.notesTitle", { name: noteFor.full_name })} onClose={function () { setNoteFor(null); }}>
          <textarea className="full-text" rows="4" value={noteText} onChange={function (e) { setNoteText(e.target.value); }} />
          <div className="form-actions"><button className="btn btn-primary" onClick={function () { update(noteFor, { notes: noteText }, "nav.notesSaved"); setNoteFor(null); }}>{t("save")}</button></div>
        </Modal>
      )}
      {attemptFor && (
        <Modal title={t("wf.nav.attemptTitle", { name: attemptFor.full_name })} onClose={function () { setAttemptFor(null); }}>
          <form className="form-grid" onSubmit={saveAttempt}>
            <label>{t("wf.nav.channel")}<select value={attemptForm.channel} onChange={function (e) { setAttemptForm(Object.assign({}, attemptForm, { channel: e.target.value })); }}>{ATTEMPT_CHANNELS.map(function (c) { return <option key={c} value={c}>{tv("wf.ch", c)}</option>; })}</select></label>
            <label>{t("wf.nav.outcome")} *<select value={attemptForm.outcome} onChange={function (e) { setAttemptForm(Object.assign({}, attemptForm, { outcome: e.target.value })); }}><option value="">--</option>{ATTEMPT_OUTCOMES.map(function (o) { return <option key={o} value={o}>{tv("wf.out", o)}</option>; })}</select></label>
            <label className="span-2">{t("notes")}<textarea rows="3" maxLength={1000} value={attemptForm.notes} onChange={function (e) { setAttemptForm(Object.assign({}, attemptForm, { notes: e.target.value })); }} /></label>
            <div className="alert alert-info span-2"><Icon name="info" size={18} /><p>{t("wf.nav.lostRule")}</p></div>
            {modalError && <p className="error-text span-2" role="alert">{modalErrorText}</p>}
            <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={function () { setAttemptFor(null); }}>{t("cancel")}</button><button className="btn btn-primary">{t("save")}</button></div>
          </form>
        </Modal>
      )}
      {escalateFor && (
        <Modal title={t("wf.nav.escalateTitle", { name: escalateFor.full_name })} onClose={function () { setEscalateFor(null); }}>
          <form onSubmit={saveEscalation}>
            <p className="muted">{escalateFor.referral_id ? t("wf.nav.escalateHelpReferral") : t("wf.nav.escalateHelp")}</p>
            <label className="field">{t("wf.escalationNote")} *<textarea rows="4" maxLength={1000} value={escalateNote} onChange={function (e) { setEscalateNote(e.target.value); }} /></label>
            {modalError && <p className="error-text" role="alert">{modalErrorText}</p>}
            <div className="form-actions"><button type="button" className="btn btn-ghost" onClick={function () { setEscalateFor(null); }}>{t("cancel")}</button><button className="btn btn-danger">{t("wf.escalate")}</button></div>
          </form>
        </Modal>
      )}
      {followupFor && (
        <Modal title={t("co.followupTitle", { name: followupFor.full_name })} onClose={function () { setFollowupFor(null); }}>
          <form className="form-grid" onSubmit={saveFollowup}>
            <label className="span-2">{t("co.followupDate")} *<input type="date" min={today} value={followupDate} onChange={function (e) { setFollowupDate(e.target.value); }} /></label>
            {modalError && <p className="error-text span-2" role="alert">{modalErrorText}</p>}
            <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={function () { setFollowupFor(null); }}>{t("cancel")}</button><button className="btn btn-primary">{t("save")}</button></div>
          </form>
        </Modal>
      )}
      {patientHistory && (
        <Modal title={t("co.historyTitle", { name: patientHistory.patient.full_name })} onClose={function () { setPatientHistory(null); }}>
          {modalError && <p className="error-text" role="alert">{modalErrorText}</p>}
          {!patientHistory.data && !modalError && <p className="muted">{t("loading")}</p>}
          {patientHistory.data && (
            <div className="followup-history">
              <h4>{t("co.historyTasks")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.tasks.map(function (x) { return <li key={"t" + x.id}><strong>{tv("task", x.task_type)}</strong> · <StatusBadge value={x.status} /><br /><small className="muted">{t("nav.due")}: {formatDate(x.due_date)} · {x.navigator_name || t("wf.nav.unassigned")}</small>{x.notes && <p>{x.notes}</p>}</li>; })}
                {patientHistory.data.tasks.length === 0 && <li className="muted">{t("noData")}</li>}
              </ul>
              <h4>{t("co.historyAttempts")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.attempts.map(function (h) { return <li key={"a" + h.id}><strong>{tv("wf.out", h.outcome)}</strong> · {tv("wf.ch", h.channel)}<br /><small className="muted">{formatDateTime(h.created_at)} · {h.attempted_by_name || "-"}</small>{h.notes && <p>{h.notes}</p>}</li>; })}
                {patientHistory.data.attempts.length === 0 && <li className="muted">{t("wf.nav.noAttempts")}</li>}
              </ul>
              <h4>{t("co.historyAppointments")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.appointments.map(function (a) { return <li key={"p" + a.id}>{formatDate(a.appointment_date)} {a.appointment_time} · {a.hospital_name} · {tv("mode", a.mode)} <StatusBadge value={a.status} />{a.missed_reason && <><br /><small>{t("wf.appt.missedReason")}: {tv("wf.missed", a.missed_reason)}</small></>}</li>; })}
                {patientHistory.data.appointments.length === 0 && <li className="muted">{t("noData")}</li>}
              </ul>
              <h4>{t("co.historyReferrals")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.referrals.map(function (r) { return <li key={"r" + r.id}><Link to={"/referrals/" + r.id}>{r.hospital_name}</Link> · {tv("priority", r.priority)} <StatusBadge value={r.status} /><br /><small className="muted">{t("co.navigator")}: {r.navigator_name || t("co.noNavigator")}</small></li>; })}
                {patientHistory.data.referrals.length === 0 && <li className="muted">{t("noData")}</li>}
              </ul>
              <h4>{t("co.historyInvestigations")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.investigations.map(function (i) { return <li key={"i" + i.id}>{tv("inv", i.investigation_type)} <StatusBadge value={i.status} /></li>; })}
                {patientHistory.data.investigations.length === 0 && <li className="muted">{t("noData")}</li>}
              </ul>
              <h4>{t("co.historyTreatments")}</h4>
              <ul className="attempt-list">
                {patientHistory.data.treatments.map(function (x) { return <li key={"x" + x.id}>{tv("tx", x.status)} · {x.facility || "-"}{x.next_followup_date && <><br /><small>{t("co.nextFollowup")}: {formatDate(x.next_followup_date)}</small></>}</li>; })}
                {patientHistory.data.treatments.length === 0 && <li className="muted">{t("noData")}</li>}
              </ul>
            </div>
          )}
        </Modal>
      )}
      {reminderFor && (
        <ReminderModal patientId={reminderFor.patient_id} taskId={reminderFor.id} referralId={reminderFor.referral_id} name={reminderFor.full_name}
          onClose={function () { setReminderFor(null); }} onSent={function () { setMessage("wf.rem.logged"); }} />
      )}
    </div>
  );
}
export default NavigationPage;
