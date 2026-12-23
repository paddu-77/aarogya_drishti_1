import { Link } from "react-router-dom";
import { useAuth } from "../../services/AuthContext";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import { PageState } from "./portalHelpers";
import NotificationItem from "./NotificationItem";

// Patient dashboard home: summary, next appointment, latest notifications
function PatientHomePage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const summary = useFetch("/patient-portal/summary");
  const notes = useFetch("/patient-portal/notifications");
  const c = summary.data && summary.data.counts;
  const next = summary.data && summary.data.next_appointment;

  const tiles = c ? [
    { to: "/patient/appointments", icon: "calendar", value: c.upcoming_appointments, label: t("pp.upcomingAppointments") },
    { to: "/patient/screenings", icon: "clipboard", value: c.screenings, label: t("pp.screeningsDone"), tone: "teal" },
    { to: "/patient/screenings", icon: "clock", value: c.awaiting_review, label: t("pp.awaitingReview"), tone: "amber" },
    { to: "/patient/referrals", icon: "referral", value: c.open_referrals, label: t("pp.openReferrals") },
    { to: "/patient/diagnostics", icon: "flask", value: c.pending_tests, label: t("pp.pendingTests"), tone: "teal" },
    { to: "/patient/follow-ups", icon: "bell", value: c.open_follow_ups, label: t("pp.openFollowUps"), tone: "amber" },
  ] : [];

  return (
    <div>
      <section className="pp-welcome">
        <div>
          <h1>{t("pp.hello", { name: user.name })}</h1>
          <p>{t("pp.patientIdLabel")}: {user.patient_code}</p>
        </div>
        <Link className="btn" to="/patient/book"><Icon name="calendarPlus" size={18} />{t("pnav.book")}</Link>
      </section>

      <PageState loading={summary.loading} error={summary.error} onRetry={summary.reload}>
        <div className="pp-stats">
          {tiles.map(function (s) {
            return (
              <Link key={s.label} to={s.to} className="pp-stat">
                <span className={"pp-stat-icon " + (s.tone || "")}><Icon name={s.icon} size={20} /></span>
                <div><strong>{s.value}</strong><span>{s.label}</span></div>
              </Link>
            );
          })}
        </div>

        <div className="pp-grid-2">
          <section className="card">
            <h2 className="pp-section-title"><Icon name="calendar" size={18} />{t("pp.nextAppointment")}</h2>
            {next ? (
              <div className="pp-item">
                <span className="pp-item-icon"><Icon name={next.mode === "VIDEO" ? "video" : "mapPin"} size={20} /></span>
                <div className="pp-item-body">
                  <p className="pp-item-title">{formatDate(next.appointment_date)} · {next.appointment_time} <StatusBadge value={next.status} /></p>
                  <p className="pp-item-meta"><span>{next.hospital_name}</span><span>{tv("mode", next.mode)}</span></p>
                </div>
              </div>
            ) : (
              <EmptyState icon="calendar" title={t("pp.noUpcoming")} text={t("pp.noUpcomingText")} actionTo="/patient/book" actionLabel={t("pnav.book")} actionIcon="calendarPlus" />
            )}
          </section>

          <section className="card">
            <h2 className="pp-section-title"><Icon name="bell" size={18} />{t("pp.latestUpdates")}</h2>
            <PageState loading={notes.loading} error={notes.error}>
              {notes.data && notes.data.length === 0 && <EmptyState icon="bell" title={t("pp.noNotifications")} text={t("pp.noNotificationsText")} />}
              <div className="pp-list">
                {(notes.data || []).slice(0, 4).map(function (n, i) { return <NotificationItem key={i} item={n} />; })}
              </div>
              {notes.data && notes.data.length > 4 && <p className="pp-note"><Link to="/patient/notifications">{t("pp.viewAll")}</Link></p>}
            </PageState>
          </section>
        </div>
      </PageState>
    </div>
  );
}
export default PatientHomePage;
