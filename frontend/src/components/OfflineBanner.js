import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import { subscribe, getState, startSyncEngine, syncNow, listJobsSafe, countJobs } from "../services/syncEngine";
import Icon from "./Icon";
import "./OfflineBanner.css";

const SYNC_ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER"];

// Connectivity + outbox status shown above every staff page
function OfflineBanner() {
  const { user } = useAuth();
  const { t } = useLang();
  const [online, setOnline] = useState(navigator.onLine);
  const [backendAvailable, setBackendAvailable] = useState(getState().backendAvailable);
  const [counts, setCounts] = useState(countJobs([]));
  const [running, setRunning] = useState(getState().running);
  const canSync = user && SYNC_ROLES.includes(user.role);

  useEffect(function () {
    let alive = true;
    function refresh() {
      setOnline(navigator.onLine);
      const state = getState();
      setBackendAvailable(state.backendAvailable);
      setRunning(state.running);
      listJobsSafe().then(function (jobs) { if (alive) setCounts(countJobs(jobs)); }).catch(function () {});
    }
    function onConnectivity() {
      setOnline(navigator.onLine);
      if (!navigator.onLine) {
        setBackendAvailable(false);
      } else if (!canSync) {
        api.get("/health/live", { timeout: 8000 })
          .then(function () { if (alive) setBackendAvailable(true); })
          .catch(function () { if (alive) setBackendAvailable(false); });
      }
    }
    window.addEventListener("online", onConnectivity);
    window.addEventListener("offline", onConnectivity);
    const unsubscribe = subscribe(refresh);
    if (canSync) { startSyncEngine(); syncNow(); }
    else onConnectivity();
    refresh();
    return function () {
      alive = false;
      unsubscribe();
      window.removeEventListener("online", onConnectivity);
      window.removeEventListener("offline", onConnectivity);
    };
  }, [canSync]);

  const waiting = counts.pending + counts.syncing + counts.waiting_login;
  const connected = online && backendAvailable !== false;
  if (connected && !running && waiting === 0 && counts.failed === 0 && counts.conflict === 0) return null;

  const link = canSync || counts.conflict > 0 ? <Link className="offline-banner-link" to="/sync">{t("off.banner.open")}</Link> : null;
  if (!connected) {
    return (
      <div className="offline-banner is-offline" role="status">
        <Icon name="alert" size={18} />
        <span>{canSync ? t("off.banner.offline") : t("off.banner.offlineView")}</span>
        {canSync && counts.unsynced > 0 && <span className="offline-banner-count">{t("off.banner.pending", { n: counts.unsynced })}</span>}
        {!canSync && counts.conflict > 0 && <span className="offline-banner-count">{t("off.banner.conflict", { n: counts.conflict })}</span>}
        {link}
      </div>
    );
  }
  return (
    <div className={"offline-banner" + (counts.failed > 0 ? " has-failed" : "")} role="status">
      <Icon name="refresh" size={16} className={running ? "offline-banner-spin" : ""} />
      {running && <span>{t("off.banner.syncing")}</span>}
      {!running && waiting > 0 && <span>{t("off.banner.waiting", { n: waiting })}</span>}
      {counts.waiting_login > 0 && <span className="offline-banner-count">{t("off.banner.login", { n: counts.waiting_login })}</span>}
      {counts.failed > 0 && <span className="offline-banner-count">{t("off.banner.failed", { n: counts.failed })}</span>}
      {counts.conflict > 0 && <span className="offline-banner-count">{t("off.banner.conflict", { n: counts.conflict })}</span>}
      {link}
    </div>
  );
}
export default OfflineBanner;
