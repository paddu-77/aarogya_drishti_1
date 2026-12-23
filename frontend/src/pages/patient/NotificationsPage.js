import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import EmptyState from "../../components/EmptyState";
import { PageHead, PageState } from "./portalHelpers";
import NotificationItem from "./NotificationItem";

function NotificationsPage() {
  const { t } = useLang();
  const res = useFetch("/patient-portal/notifications");
  return (
    <div>
      <PageHead title={t("pnav.notifications")} subtitle={t("notif.subtitle")} />
      <PageState loading={res.loading} error={res.error} onRetry={res.reload}>
        {res.data && res.data.length === 0 ? (
          <div className="card"><EmptyState icon="bell" title={t("pp.noNotifications")} text={t("pp.noNotificationsText")} /></div>
        ) : (
          <div className="pp-list">{(res.data || []).map(function (n, i) { return <NotificationItem key={i} item={n} />; })}</div>
        )}
      </PageState>
    </div>
  );
}
export default NotificationsPage;
