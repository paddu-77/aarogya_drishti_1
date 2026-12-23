import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import { PageHead, PageState } from "./portalHelpers";

// Follow-up reminders: upcoming appointments + follow-up actions arranged by the care team
function MyFollowUpsPage() {
  const { t, tv } = useLang();
  const res = useFetch("/patient-portal/follow-ups");
  const tasks = res.data ? res.data.tasks : [];
  const upcoming = res.data ? res.data.upcoming_appointments : [];

  return (
    <div>
      <PageHead title={t("pnav.followUps")} subtitle={t("fu.subtitle")} />
      <PageState loading={res.loading} error={res.error} onRetry={res.reload}>
        {tasks.length === 0 && upcoming.length === 0 ? (
          <div className="card"><EmptyState icon="clock" title={t("fu.none")} text={t("fu.noneText")} actionTo="/patient/book" actionLabel={t("pnav.book")} actionIcon="calendarPlus" /></div>
        ) : (
          <>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="calendar" size={18} />{t("fu.upcomingVisits")}</h2>
              {upcoming.length === 0 ? <p className="muted">{t("appt.noUpcoming")}</p> : (
                <div className="pp-list">
                  {upcoming.map(function (a) {
                    return (
                      <div key={a.id} className="pp-item">
                        <span className="pp-item-icon"><Icon name="bell" size={20} /></span>
                        <div className="pp-item-body">
                          <p className="pp-item-title">{t("fu.visitReminder", { date: formatDate(a.appointment_date), time: a.appointment_time })} <StatusBadge value={a.status} /></p>
                          <p className="pp-item-meta"><span>{a.hospital_name}</span><span>{tv("mode", a.mode)}</span></p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="clock" size={18} />{t("fu.careTeam")}</h2>
              {tasks.length === 0 ? <p className="muted">{t("fu.noTasks")}</p> : (
                <div className="pp-list">
                  {tasks.map(function (task) {
                    return (
                      <div key={task.id} className="pp-item">
                        <span className="pp-item-icon"><Icon name="phone" size={20} /></span>
                        <div className="pp-item-body">
                          <p className="pp-item-title">{tv("task", task.task_type)} <StatusBadge value={task.status} /></p>
                          <p className="pp-item-meta">
                            {task.due_date && <span><Icon name="calendar" size={14} />{t("fu.due", { date: formatDate(task.due_date) })}</span>}
                            {task.hospital_name && <span>{task.hospital_name}</span>}
                          </p>
                          <p className="pp-item-text">{t("taskHelp." + task.task_type)}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </PageState>
    </div>
  );
}
export default MyFollowUpsPage;
