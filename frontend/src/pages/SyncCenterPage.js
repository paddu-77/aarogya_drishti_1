import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useLang } from "../translations/LanguageContext";
import { formatDateTime } from "../services/labels";
import { currentUserRole, isAvailable } from "../services/offlineStore";
import { subscribe, getState, startSyncEngine, syncNow, listJobsSafe, countJobs, describeError, retryJob, discardJob, clearLocalData } from "../services/syncEngine";
import { canInstall, isInstalled, isServiceWorkerReady, promptInstall, onInstallChange } from "../services/registerSW";
import Icon from "../components/Icon";
import "./SyncCenterPage.css";

const TABS = ["pending", "syncing", "waiting_login", "failed", "conflict", "synced"];

// Short progress text for a screening job, e.g. "photos 2/3"
function progressText(job, t) {
  if (job.type !== "screening") return "";
  const p = job.progress || {};
  const total = (job.photos || []).length;
  const up = Object.keys(p.uploaded || {}).length;
  if (p.submitted) return t("off.prog.submitted");
  if (p.screeningId) return t("off.prog.photos", { n: up, total: total });
  if (p.patientId) return t("off.prog.patient");
  return t("off.prog.notStarted");
}

function SyncCenterPage() {
  const { t } = useLang();
  const [jobs, setJobs] = useState([]);
  const [tab, setTab] = useState("pending");
  const [online, setOnline] = useState(navigator.onLine);
  const [engine, setEngine] = useState(getState());
  const [message, setMessage] = useState(null); // { key, error? }
  const [installable, setInstallable] = useState(canInstall());
  const [serviceWorkerReady, setServiceWorkerReady] = useState(isServiceWorkerReady());
  const supported = isAvailable();
  const canSync = ["HEALTH_WORKER", "MEDICAL_OFFICER"].includes(currentUserRole());

  function refresh() {
    const state = getState();
    setOnline(navigator.onLine && state.backendAvailable !== false);
    setEngine(state);
    listJobsSafe().then(setJobs).catch(function (err) { setMessage({ error: err }); });
  }

  useEffect(function () {
    if (canSync) startSyncEngine();
    const unsubscribe = subscribe(refresh);
    const offInstall = onInstallChange(function () {
      setInstallable(canInstall());
      setServiceWorkerReady(isServiceWorkerReady());
    });
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    refresh();
    return function () {
      unsubscribe(); offInstall();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [canSync]);

  const counts = countJobs(jobs);
  const pendingPatientsCount = jobs.filter(function (job) { return job.type === "patient" && job.status !== "synced"; }).length;
  const pendingScreeningsCount = jobs.filter(function (job) { return job.type === "screening" && job.status !== "synced"; }).length;
  const pendingPhotosCount = jobs.reduce(function (total, job) {
    if (job.type !== "screening" || job.status === "synced") return total;
    const uploaded = (job.progress && job.progress.uploaded) || {};
    return total + (job.photos || []).filter(function (photo) { return !uploaded[photo.client_uuid]; }).length;
  }, 0);
  const syncedPhotosCount = jobs.reduce(function (total, job) {
    return total + (job.status === "synced" && job.result && job.result.image_ids ? job.result.image_ids.length : 0);
  }, 0);
  const failedRecordsCount = jobs.filter(function (job) { return job.status === "failed" || job.status === "conflict"; }).length;
  const successfulRecordsCount = jobs.filter(function (job) { return job.status === "synced"; }).length;
  const shown = jobs.filter(function (j) { return j.status === tab; });
  if (tab === "synced") shown.sort(function (a, b) { return (b.syncedAt || 0) - (a.syncedAt || 0); });

  function messageText() {
    if (!message) return "";
    if (message.error) return message.error.i18nKey ? t(message.error.i18nKey) : t("off.err.storage");
    return t(message.key, message.vars);
  }

  async function onSyncNow() {
    setMessage(null);
    await syncNow({ force: true });
    refresh();
  }
  async function onRetry(job) { setMessage(null); await retryJob(job.id); refresh(); }
  async function onDiscard(job) {
    if (!window.confirm(t("off.discardConfirm", { name: job.label || "-" }))) return;
    await discardJob(job.id);
    setMessage({ key: "off.discarded" });
    refresh();
  }
  async function onClearAll() {
    const warning = counts.unsynced > 0 ? t("off.clearConfirmUnsynced", { n: counts.unsynced }) : t("off.clearConfirm");
    if (!window.confirm(warning)) return;
    try { await clearLocalData(); setMessage({ key: "off.cleared" }); }
    catch (err) { setMessage({ error: err }); }
    refresh();
  }
  async function onInstall() {
    const outcome = await promptInstall();
    setInstallable(canInstall());
    if (outcome === "accepted") setMessage({ key: "off.installAccepted" });
  }

  return (
    <div className="sync-page">
      <div className="page-head">
        <div><h1>{t("syncCenter")}</h1><p>{t("off.subtitle")}</p></div>
        <div className="row-actions">
          <button className="btn btn-primary" disabled={!canSync || !online || engine.running || !supported} onClick={onSyncNow}>
            <Icon name="refresh" size={16} />{engine.running ? t("off.syncing") : t("off.syncNow")}
          </button>
        </div>
      </div>

      {!supported && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{t("off.err.unsupported")}</p></div>}
      {message && <p className={message.error ? "error-text" : "success-text"} role="status">{messageText()}</p>}
      {engine.lastError && <p className="error-text" role="alert">{describeError(engine.lastError, t)}</p>}

      <div className="sync-status card">
        <div className={"sync-conn " + (online ? "is-online" : "is-offline")}>
          <Icon name={online ? "globe" : "alert"} size={20} />
          <div><strong>{online ? t("off.online") : t("off.offline")}</strong>
            <span className="muted">{engine.lastRunAt ? t("off.lastRun", { time: formatDateTime(engine.lastRunAt) }) : t("off.neverRun")}</span></div>
        </div>
        <div className="sync-summary card" aria-label={t("off.summaryTitle")}>
          <strong>{t("off.summaryTitle")}</strong>
          <div className="sync-counts">
            <div className="sync-count"><strong>{pendingPatientsCount}</strong><span>{t("off.pendingPatients")}</span></div>
            <div className="sync-count"><strong>{pendingScreeningsCount}</strong><span>{t("off.pendingScreenings")}</span></div>
            <div className="sync-count"><strong>{pendingPhotosCount}</strong><span>{t("off.pendingPhotos")}</span></div>
            <div className="sync-count sync-synced"><strong>{successfulRecordsCount + syncedPhotosCount}</strong><span>{t("off.successfulRecords")}</span></div>
            <div className="sync-count sync-failed"><strong>{failedRecordsCount}</strong><span>{t("off.failedRecords")}</span></div>
          </div>
          {engine.running && <p className="muted" role="status">{t("off.syncProgress", { n: counts.syncing })}</p>}
        </div>
        <div className="sync-counts">
          {TABS.map(function (s) {
            return <div key={s} className={"sync-count sync-" + s}><strong>{counts[s] || 0}</strong><span>{t("off.status." + s)}</span></div>;
          })}
        </div>
      </div>

      <div className="tabs" role="tablist">
        {TABS.map(function (s) {
          return <button key={s} role="tab" aria-selected={tab === s} className={tab === s ? "on" : ""} onClick={function () { setTab(s); }}>{t("off.status." + s)} ({counts[s] || 0})</button>;
        })}
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("off.col.type")}</th><th>{t("patientName")}</th><th>{t("off.col.created")}</th><th>{t("nav.attempts")}</th>
            <th>{tab === "synced" ? t("off.col.server") : t("off.col.lastError")}</th><th>{tab === "synced" ? t("off.col.syncedAt") : t("off.col.nextRetry")}</th><th>{t("actions")}</th></tr></thead>
          <tbody>
            {shown.map(function (job) {
              const r = job.result || {};
              return (
                <tr key={job.id}>
                  <td><strong>{t("off.type." + job.type)}</strong>{job.type === "screening" && <span className="muted sync-sub">{progressText(job, t)}</span>}</td>
                  <td>{job.label || "-"}</td>
                  <td>{formatDateTime(job.createdAt)}</td>
                  <td>{job.attempts || 0}</td>
                  <td>
                    {tab === "synced"
                      ? (job.type === "patient"
                        ? <span>{t("patientId")}: <strong>{r.patient_code || "-"}</strong></span>
                        : <span>{r.screening_id ? <Link to={"/cases/" + r.screening_id}>{t("scr.screeningNo", { id: r.screening_id })}</Link> : "-"}
                          {r.image_ids && <span className="muted sync-sub">{t("scr.photos", { n: r.image_ids.length })}</span>}
                          {r.analyzeError && <span className="muted sync-sub">{t("off.aiSkipped")}</span>}</span>)
                      : <span className={job.lastError ? "sync-error" : "muted"}>{job.lastError ? describeError(job.lastError, t) : "-"}</span>}
                  </td>
                  <td>{tab === "synced" ? formatDateTime(job.syncedAt) : job.nextRetryAt ? formatDateTime(job.nextRetryAt) : "-"}</td>
                  <td className="row-actions">
                    {(job.status === "failed" || job.status === "waiting_login") && <button className="btn btn-outline btn-sm" disabled={!online} onClick={function () { onRetry(job); }}>{t("retry")}</button>}
                    {job.type !== "locked" && job.status !== "synced" && job.status !== "syncing" && <button className="btn btn-danger btn-sm" onClick={function () { onDiscard(job); }}>{t("off.discard")}</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && <div className="empty">{t("off.empty")}</div>}
      </div>
      {tab === "waiting_login" && counts.waiting_login > 0 && <p className="muted">{t("off.waitingLoginHelp")}</p>}
      {tab === "failed" && counts.failed > 0 && <p className="muted">{t("off.failedHelp")}</p>}
      {tab === "failed" && jobs.some(function (j) { return j.status === "failed" && j.retryExhausted; }) && <p className="muted">{t("off.retryExhausted")}</p>}
      {tab === "conflict" && counts.conflict > 0 && <p className="muted">{t("off.conflictHelp")}</p>}

      <div className="grid-2 sync-info">
        <div className="card">
          <h3><Icon name="lock" size={18} /> {t("off.securityTitle")}</h3>
          <p>{t("off.securityText")}</p>
          <p className="muted">{t("off.securityLimit")}</p>
          <button className="btn btn-danger" onClick={onClearAll} disabled={!supported || jobs.some(function (j) { return j.type === "locked"; })}>{t("off.clearAll")}</button>
        </div>
        <div className="card">
          <h3><Icon name="smartphone" size={18} /> {t("off.installTitle")}</h3>
          {serviceWorkerReady && <p className="success-text" role="status">{t("off.appReady")}</p>}
          {isInstalled() ? <p className="success-text">{t("off.installed")}</p> : (
            <div>
              <p>{t("off.installText")}</p>
              {installable && <button className="btn btn-primary" onClick={onInstall}><Icon name="download" size={16} />{t("off.installBtn")}</button>}
              <ol className="sync-steps">
                <li>{t("off.installStep1")}</li>
                <li>{t("off.installStep2")}</li>
                <li>{t("off.installStep3")}</li>
              </ol>
              <p className="muted">{t("off.installNote")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default SyncCenterPage;
