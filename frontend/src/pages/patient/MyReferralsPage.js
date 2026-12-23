import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import { PageHead, PageState, Steps, REFERRAL_STAGES } from "./portalHelpers";

// Referral status + specialist consultation details
function MyReferralsPage() {
  const { t, tv } = useLang();
  const res = useFetch("/patient-portal/referrals");
  const refs = res.data ? res.data.referrals : [];
  const consults = res.data ? res.data.consultations : [];

  return (
    <div>
      <PageHead title={t("pnav.referrals")} subtitle={t("ref.subtitle")} />
      <PageState loading={res.loading} error={res.error} onRetry={res.reload}>
        <section className="card">
          <h2 className="pp-section-title"><Icon name="referral" size={18} />{t("ref.status")}</h2>
          {refs.length === 0 ? <EmptyState icon="referral" title={t("ref.none")} text={t("ref.noneText")} /> : (
            <div className="pp-list">
              {refs.map(function (r) {
                return (
                  <div key={r.id} className="pp-item">
                    <span className="pp-item-icon"><Icon name="referral" size={20} /></span>
                    <div className="pp-item-body">
                      <p className="pp-item-title">{r.hospital_name} <StatusBadge value={r.status} /> <StatusBadge value={r.priority} label={tv("priority", r.priority)} /></p>
                      <p className="pp-item-meta">
                        <span><Icon name="stethoscope" size={14} />{tv("specialty", r.specialty)}</span>
                        <span><Icon name="calendar" size={14} />{t("ref.referredOn", { date: formatDate(r.referral_date) })}</span>
                      </p>
                      <Steps stages={REFERRAL_STAGES} current={r.status} />
                      <dl className="pp-details">
                        <div><dt>{t("ref.referredBy")}</dt><dd>{r.officer_name || "-"}</dd></div>
                        <div><dt>{t("ref.specialist")}</dt><dd>{r.specialist_name || t("ref.toBeAssigned")}</dd></div>
                        {r.navigator_name && <div><dt>{t("co.yourNavigator")}</dt><dd>{r.navigator_name}</dd></div>}
                        <div><dt>{t("ref.reason")}</dt><dd>{r.reason}</dd></div>
                        {r.specialist_assessment && <div><dt>{t("ref.assessment")}</dt><dd>{r.specialist_assessment}</dd></div>}
                        {r.recommendation && <div><dt>{t("ref.recommendation")}</dt><dd>{r.recommendation}</dd></div>}
                      </dl>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card">
          <h2 className="pp-section-title"><Icon name="stethoscope" size={18} />{t("ref.consultations")}</h2>
          {consults.length === 0 ? <p className="muted">{t("ref.noConsultations")}</p> : (
            <div className="pp-list">
              {consults.map(function (c) {
                return (
                  <div key={c.id} className="pp-item">
                    <span className="pp-item-icon"><Icon name={c.is_demo_call ? "video" : "stethoscope"} size={20} /></span>
                    <div className="pp-item-body">
                      <p className="pp-item-title">{formatDateTime(c.created_at)}{c.is_demo_call && <span className="badge badge-amber">{t("ref.demoCall")}</span>}</p>
                      <p className="pp-item-meta"><span><Icon name="user" size={14} />{c.specialist_name || "-"}</span>{c.mode && <span>{tv("mode", c.mode)}</span>}</p>
                      {c.outcome && <p className="pp-item-text"><strong>{t("ref.outcome")}:</strong> {tv("outcome", c.outcome)}</p>}
                      {c.recommendation && <p className="pp-item-text"><strong>{t("tele.recommendation")}:</strong> {c.recommendation}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </PageState>
    </div>
  );
}
export default MyReferralsPage;
