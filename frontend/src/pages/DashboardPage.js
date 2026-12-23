import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import ChartCard from "../components/ChartCard";
import StatusBadge from "../components/StatusBadge";
import StatCard from "../components/StatCard";
import Skeleton from "../components/Skeleton";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import { formatDateTime, formatMonth } from "../services/labels";
import "./DashboardPage.css";

const MFA_BANNER_KEY = "ad_mfa_banner_hidden";

function DashboardPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [data, setData] = useState(null);
  const [queue, setQueue] = useState([]);
  const [queueError, setQueueError] = useState(null);
  const [queueLoading, setQueueLoading] = useState(false);
  const [error, setError] = useState(null);
  const [me, setMe] = useState(null);
  const [mfaHidden, setMfaHidden] = useState(function () { return sessionStorage.getItem(MFA_BANNER_KEY + "_" + user.id) === "1"; });
  const requestIdRef = useRef(0);
  const tracksReferrals = user.role === "MEDICAL_OFFICER" || user.role === "NAVIGATOR";
  const monthlyData = useMemo(function () {
    return data ? data.monthly.map(function (row) { return Object.assign({}, row, { name: formatMonth(row.month_key) }); }) : [];
  }, [data]);

  function loadDashboard() {
    const requestId = ++requestIdRef.current;
    setError(null);
    setData(null);
    setQueue([]);
    setMe(null);
    setQueueError(null);
    api.get("/dashboard/summary").then(function (r) {
      if (requestId === requestIdRef.current) setData(r.data);
    }).catch(function (e) {
      if (requestId === requestIdRef.current) setError(e);
    });
    api.get("/auth/me").then(function (r) { setMe(r.data.user); }).catch(function () {});
    let queueRequest = null;
    if (user.role === "MEDICAL_OFFICER") queueRequest = api.get("/screenings?status=SUBMITTED,UNDER_REVIEW");
    if (user.role === "SPECIALIST") queueRequest = api.get("/referrals");
    if (user.role === "NAVIGATOR") queueRequest = api.get("/navigation?status=OPEN");
    if (user.role === "HEALTH_WORKER") queueRequest = api.get("/screenings");
    if (queueRequest) {
      setQueueLoading(true);
      queueRequest.then(function (r) {
        if (requestId === requestIdRef.current) setQueue(r.data.slice(0, 6));
      }).catch(function (e) {
        if (requestId === requestIdRef.current) setQueueError(e);
      }).finally(function () {
        if (requestId === requestIdRef.current) setQueueLoading(false);
      });
    }
  }

  useEffect(function () {
    loadDashboard();
    window.addEventListener("aarogya:sync-complete", loadDashboard);
    return function () {
      requestIdRef.current += 1;
      window.removeEventListener("aarogya:sync-complete", loadDashboard);
    };
  }, [user.role, user.id]);

  if (error) return <div className="card error-text" role="alert">{errorMessage(error, t)} <button type="button" className="btn btn-ghost btn-sm" onClick={loadDashboard}>{t("retry")}</button></div>;
  if (!data) return <Skeleton kind="dashboard" />;
  const c = data.counts;
  const admin = user.role === "DISTRICT_ADMIN";
  const screeningsTarget = admin ? "/district" : user.role === "HEALTH_WORKER" ? "/screening-history" :
    user.role === "MEDICAL_OFFICER" ? "/reviews" : user.role === "SPECIALIST" ? "/referrals" : "/navigation";
  const showMfaBanner = me && me.mfa_recommended && !me.mfa_enabled && !mfaHidden;

  function hideMfaBanner() {
    sessionStorage.setItem(MFA_BANNER_KEY + "_" + user.id, "1");
    setMfaHidden(true);
  }

  const actions = {
    HEALTH_WORKER: [
      { to: "/screening/new", icon: "plus", key: "newScreening" },
      { to: "/patients?register=1", icon: "userPlus", key: "addPatient" },
      { to: "/patients", icon: "users", key: "patients" },
      { to: "/screening-history", icon: "clipboard", key: "screeningHistory" },
      { to: "/follow-ups", icon: "phone", key: "followupTasks" },
    ],
    MEDICAL_OFFICER: [
      { to: "/reviews", icon: "clipboardCheck", key: "reviews" },
      { to: "/ai-results", icon: "sparkles", key: "aiResults" },
      { to: "/referrals", icon: "referral", key: "referrals" },
      { to: "/appointments", icon: "calendar", key: "appointments" },
      { to: "/diagnostics", icon: "flask", key: "diagnostics" },
    ],
    SPECIALIST: [
      { to: "/referrals", icon: "referral", key: "referrals" },
      { to: "/appointments", icon: "calendar", key: "appointments" },
      { to: "/telemedicine", icon: "video", key: "telemedicine" },
      { to: "/diagnostics", icon: "flask", key: "diagnostics" },
      { to: "/patients", icon: "users", key: "patients" },
    ],
    NAVIGATOR: [
      { to: "/navigation", icon: "phone", key: "navigation" },
      { to: "/appointments", icon: "calendar", key: "appointments" },
      { to: "/referrals", icon: "referral", key: "referrals" },
      { to: "/patients", icon: "users", key: "patients" },
      { to: "/telemedicine", icon: "video", key: "telemedicine" },
    ],
    DISTRICT_ADMIN: [
      { to: "/district", icon: "barChart", key: "district" },
      { to: "/system", icon: "monitor", key: "nav.system" },
      { to: "/users", icon: "settings", key: "users" },
      { to: "/audit", icon: "list", key: "auditLogs" },
      { to: "/reports", icon: "fileText", key: "nav.reports" },
    ],
  }[user.role] || [];

  const stats = [
    { label: t("totalPatients"), value: c.total_patients, to: admin ? "/district" : "/patients", icon: "users", tone: "teal" },
    { label: t("totalScreenings"), value: c.total_screenings, to: screeningsTarget, icon: "clipboard", tone: "blue" },
    { label: t("pendingReviews"), value: c.pending_reviews, to: admin ? "/district" : user.role === "MEDICAL_OFFICER" ? "/reviews" : null, icon: "clipboardCheck", tone: "amber" },
    { label: t("completedScreenings"), value: c.reviewed_cases, to: admin ? "/district" : "/ai-results", icon: "checkCircle", tone: "green" },
    { label: t("highPriorityReferrals"), value: c.urgent_referrals, to: admin ? "/district" : "/referrals", icon: "alert", tone: "red" },
    { label: t("pendingAppointments"), value: c.upcoming_appointments, to: admin ? "/district" : "/appointments", icon: "calendar", tone: "teal" },
    { label: t("completedFollowups"), value: c.completed_followups, to: admin ? "/district" : user.role === "HEALTH_WORKER" ? "/follow-ups" : "/navigation", icon: "phone", tone: "green" },
    { label: t("todayScreenings"), value: c.today_screenings, to: screeningsTarget, icon: "activity", tone: "blue" },
  ];
  if (tracksReferrals) {
    stats.splice(5, 0, { label: t("ins.dOverdue"), value: c.overdue_referrals, to: "/referrals", icon: "clock", tone: "amber" });
  }

  return (
    <div className={"dash dash-" + user.role}>
      <section className="dash-identity">
        <div>
          <p className="dash-place">{t("brand.district")} · {t("brand.state")}</p>
          <h1>{t("dash.welcome", { name: user.name })}</h1>
          <p>{t("dash.title." + user.role)}</p>
        </div>
        <button type="button" className="btn btn-ghost dash-refresh" onClick={loadDashboard}><Icon name="refresh" size={16} />{t("retry")}</button>
      </section>

      {showMfaBanner && (
        <div className="alert alert-warn dash-mfa-banner" role="status">
          <Icon name="shield" size={18} />
          <p>{t("ins.dashMfaBanner")}</p>
          <div className="dash-mfa-actions">
            <Link className="btn btn-primary btn-sm" to="/security">{t("ins.dashMfaSetup")}</Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={hideMfaBanner}>{t("ins.dashDismiss")}</button>
          </div>
        </div>
      )}

      <section className="grid-stats" aria-label={t("nav.overview")}>
        {stats.map(function (item) {
          return <StatCard key={item.label} label={item.label} value={item.value} to={item.to} icon={item.icon} tone={item.tone} />;
        })}
      </section>

      <section className="dash-actions" aria-label={t("actions")}>
        {actions.map(function (action) {
          return (
            <Link key={action.to + action.key} to={action.to} className="dash-action">
              <Icon name={action.icon} size={18} />
              <span>{t(action.key)}</span>
            </Link>
          );
        })}
      </section>

      {admin && data.small_cell_threshold > 0 && <p className="muted" role="note">{t("dash.smallCellsHidden", { n: data.small_cell_threshold })}</p>}

      <section className="dash-analytics">
        <div className="dash-wide"><ChartCard title={t("villageChart")} data={data.by_village} type="bar" /></div>
        <ChartCard title={t("monthlyChart")} data={monthlyData} type="line" />
        <ChartCard title={t("phcChart")} data={data.by_phc} type="bar" />
        <ChartCard title={t("statusChart")} data={data.by_status} type="pie" translate="st" />
        <div className="dash-wide"><ChartCard title={t("referralChart")} data={data.referral_stats} type="pie" translate="st" /></div>
      </section>

      <section className="dash-lower">
        {["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"].includes(user.role) && (
          <div className="dash-panel">
            <h2>{t("dash.queue." + user.role)}</h2>
            {queueError && <p className="error-text" role="alert">{t("dash.queueError")} {errorMessage(queueError, t)} <button type="button" className="btn btn-ghost btn-sm" onClick={loadDashboard}>{t("retry")}</button></p>}
            {queueLoading ? <p className="muted">{t("loading")}</p> : queue.length ? <ol className="dash-queue">
              {queue.map(function (q, index) {
                const link = user.role === "SPECIALIST" ? "/referrals/" + q.id : user.role === "NAVIGATOR" ? "/navigation" : "/cases/" + q.id;
                return (
                  <li key={q.id}>
                    <Link to={link}>
                      <em>{index + 1}</em>
                      <span><strong>{q.full_name}</strong><small>{q.patient_code} · {q.village || q.hospital_name || tv("task", q.task_type)}</small></span>
                      <StatusBadge value={q.priority || q.status} />
                    </Link>
                  </li>
                );
              })}
            </ol> : !queueError && <EmptyState icon="clipboard" title={t("noData")} />}
          </div>
        )}
        {data.recent_activity && (
          <div className="dash-panel">
            <h2>{t("recentActivity")}</h2>
            <ul className="activity">
              {data.recent_activity.length === 0 && <li className="muted">{t("noData")}</li>}
              {data.recent_activity.map(function (a, i) {
                const who = a.user_name || (a.patient_account_id ? t("audit.patientPortal") : t("audit.system"));
                return <li key={i}><span className="dot"></span><div><strong>{who}</strong> {tv("action", a.action)} · {tv("entity", a.entity)} #{a.entity_id}<small>{formatDateTime(a.created_at)}</small></div></li>;
              })}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
export default DashboardPage;
