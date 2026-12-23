import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import Icon from "../components/Icon";
import { isInstalled, isServiceWorkerReady } from "../services/registerSW";
import { getState, listJobsSafe, countJobs } from "../services/syncEngine";
import "./SystemMonitorPage.css";

function tone(status) {
  if (status === "ok" || status === "configured") return "ok";
  if (status === "development_mode" || status === "not_configured" || status === "degraded") return "warn";
  return "err";
}

function ServiceCard(props) {
  return (
    <div className="mon-card">
      <span className={"status-dot " + tone(props.status)}></span>
      <Icon name={props.icon} size={18} />
      <div>
        <strong>{props.title}</strong>
        <small>{props.detail}</small>
      </div>
    </div>
  );
}

function formatUptime(seconds) {
  const s = Number(seconds) || 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h + "h " + m + "m";
}

function SystemMonitorPage() {
  const { t } = useLang();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [jobs, setJobs] = useState({ pending: 0, failed: 0, conflict: 0, unsynced: 0 });
  const [backendAvailable, setBackendAvailable] = useState(getState().backendAvailable);

  function load() {
    setError(null);
    api.get("/dashboard/ops-health").then(function (r) { setData(r.data); }).catch(function (e) { setError(e); });
    listJobsSafe().then(function (list) { setJobs(countJobs(list)); }).catch(function () {});
    setBackendAvailable(getState().backendAvailable);
  }

  useEffect(function () {
    load();
    function onNet() { setOnline(navigator.onLine); }
    window.addEventListener("online", onNet);
    window.addEventListener("offline", onNet);
    const timer = window.setInterval(load, 30000);
    return function () {
      window.removeEventListener("online", onNet);
      window.removeEventListener("offline", onNet);
      window.clearInterval(timer);
    };
  }, []);

  const svc = data && data.services;
  const perf = data && data.performance;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("mon.title")}</h1>
          <p>{t("mon.lead")}</p>
        </div>
        <button type="button" className="btn btn-outline" onClick={load}><Icon name="refresh" size={16} />{t("mon.refresh")}</button>
      </div>
      {error && <p className="error-text" role="alert">{errorMessage(error, t)}</p>}
      {!data && !error && <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>}
      {data && (
        <>
          <h2 className="mon-h">{t("mon.services")}</h2>
          <div className="mon-grid">
            <ServiceCard icon="server" title={t("mon.api")} status="ok" detail={t("mon.ok") + " · v" + data.version} />
            <ServiceCard icon="database" title={t("mon.db")} status={svc.database.status} detail={svc.database.connected ? (svc.database.latency_ms + " ms") : t("mon.error")} />
            <ServiceCard icon="sparkles" title={t("mon.ai")} status={svc.ai.status === "ok" ? "ok" : svc.ai.configured ? "error" : "not_configured"} detail={svc.ai.is_demo ? t("mon.demo") : (svc.ai.status)} />
            <ServiceCard icon="hardDrive" title={t("mon.storage")} status={svc.storage.status} detail={svc.storage.accessible ? t("mon.files") + ": " + svc.storage.file_count : t("mon.error")} />
            <ServiceCard icon="globe" title={t("mon.frontend")} status="ok" detail={window.location.origin} />
            <ServiceCard icon="mail" title={t("mon.sms")} status={svc.sms.status} detail={svc.sms.status} />
          </div>

          <h2 className="mon-h">{t("mon.performance")}</h2>
          <p className="muted">{t("mon.processNote")}</p>
          <div className="grid-stats">
            <div className="card"><span className="muted">{t("mon.uptime")}</span><strong className="mon-num">{formatUptime(data.process.uptime_s)}</strong></div>
            <div className="card"><span className="muted">{t("mon.requests")}</span><strong className="mon-num">{perf.requests}</strong></div>
            <div className="card"><span className="muted">{t("mon.avg")}</span><strong className="mon-num">{perf.avg_duration_ms} ms</strong></div>
            <div className="card"><span className="muted">{t("mon.err4")}</span><strong className="mon-num">{perf.status_4xx}</strong></div>
            <div className="card"><span className="muted">{t("mon.err5")}</span><strong className="mon-num">{perf.status_5xx}</strong></div>
            <div className="card"><span className="muted">{t("mon.authFail")}</span><strong className="mon-num">{perf.auth_failures}</strong></div>
          </div>

          <h2 className="mon-h">{t("mon.database")}</h2>
          <div className="info-list card">
            <div><span>{t("mon.pool")}</span><strong>{svc.database.pool_total} / {svc.database.pool_idle} / {svc.database.pool_waiting}</strong></div>
            <div><span>{t("mon.latency")}</span><strong>{svc.database.latency_ms == null ? "—" : svc.database.latency_ms + " ms"}</strong></div>
            <div><span>{t("mon.slow")}</span><strong>{perf.slow_queries}</strong></div>
            <div><span>{t("mon.poolErrors")}</span><strong>{perf.db_pool_errors}</strong></div>
            <div><span>{t("mon.migrations")}</span><strong>{data.migrations.applied ? t("mon.ok") : t("mon.warn")}</strong></div>
          </div>

          <h2 className="mon-h">{t("mon.logs")}</h2>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t("time")}</th><th>Method</th><th>Path</th><th>{t("status")}</th><th>ms</th></tr></thead>
              <tbody>
                {(data.recent_failures || []).map(function (row, i) {
                  return <tr key={i}><td>{row.ts}</td><td>{row.method}</td><td>{row.path}</td><td>{row.status}</td><td>{row.duration_ms}</td></tr>;
                })}
              </tbody>
            </table>
            {(!data.recent_failures || !data.recent_failures.length) && <div className="empty">{t("mon.noFailures")}</div>}
          </div>
        </>
      )}

      <h2 className="mon-h">{t("mon.pwa")}</h2>
      <div className="mon-grid">
        <ServiceCard icon={online ? "wifi" : "wifiOff"} title={online ? t("pwa.online") : t("pwa.offline")} status={online ? "ok" : "error"} detail={backendAvailable === false ? t("mon.warn") : ""} />
        <ServiceCard icon="refresh" title={t("syncCenter")} status={jobs.failed ? "error" : jobs.unsynced ? "warn" : "ok"} detail={(jobs.unsynced || 0) + " / " + (jobs.failed || 0)} />
        <ServiceCard icon="smartphone" title={isInstalled() ? t("pwa.installed") : t("pwa.browser")} status="ok" detail={isServiceWorkerReady() ? t("pwa.swReady") : t("pwa.swIdle")} />
      </div>
    </div>
  );
}
export default SystemMonitorPage;
