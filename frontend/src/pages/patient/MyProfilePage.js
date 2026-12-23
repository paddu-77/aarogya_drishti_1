import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";
import { PageHead, PageState } from "./portalHelpers";

function Detail(props) {
  return <div><dt>{props.label}</dt><dd>{props.value || props.value === 0 ? props.value : "-"}</dd></div>;
}

// Patient profile + personal details. Stored values (names, places, history) are shown as recorded.
function MyProfilePage() {
  const { t, tv } = useLang();
  const me = useFetch("/patient-portal/me");
  const p = me.data && me.data.patient;
  const acc = me.data && me.data.account;

  return (
    <div>
      <PageHead title={t("pnav.profile")} subtitle={t("profile.subtitle")} />
      <PageState loading={me.loading} error={me.error} onRetry={me.reload}>
        {p && (
          <>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="user" size={18} />{t("profile.patientProfile")}</h2>
              <dl className="pp-details">
                <Detail label={t("patientName")} value={p.full_name} />
                <Detail label={t("patientId")} value={p.patient_code} />
                <Detail label={t("age")} value={p.age} />
                <Detail label={t("gender")} value={tv("gender", p.gender)} />
                <Detail label={t("dob")} value={p.date_of_birth ? formatDate(p.date_of_birth) : null} />
                <Detail label={t("profile.registeredOn")} value={formatDate(p.created_at)} />
              </dl>
            </section>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="mapPin" size={18} />{t("profile.personalDetails")}</h2>
              <dl className="pp-details">
                <Detail label={t("mobile")} value={"+91 " + p.mobile} />
                <Detail label={t("village")} value={p.village} />
                <Detail label={t("habitation")} value={p.habitation} />
                <Detail label={t("gramPanchayat")} value={p.gram_panchayat} />
                <Detail label={t("mandal")} value={p.mandal} />
                <Detail label={t("phc")} value={p.phc} />
              </dl>
            </section>
            <div className="pp-grid-2">
              <section className="card">
                <h2 className="pp-section-title"><Icon name="activity" size={18} />{t("medicalHistory")}</h2>
                <p>{p.medical_history || t("profile.noHistory")}</p>
                <h3 className="pp-section-title pp-subtitle"><Icon name="shield" size={16} />{t("profile.consents")}</h3>
                {me.data.consents.length === 0 ? <p className="muted">{t("profile.noConsents")}</p> : (
                  <ul className="pp-list pp-plain-list">
                    {me.data.consents.map(function (c, i) {
                      return <li key={i} className="pp-item-meta"><span><Icon name="checkCircle" size={15} />{t("profile.consentGiven", { date: formatDate(c.created_at) })}</span></li>;
                    })}
                  </ul>
                )}
              </section>
              <section className="card">
                <h2 className="pp-section-title"><Icon name="lock" size={18} />{t("profile.account")}</h2>
                <dl className="pp-details">
                  <Detail label={t("profile.loginMethod")} value={t("profile.loginMethodOtp")} />
                  <Detail label={t("profile.lastLogin")} value={acc && acc.last_login_at ? formatDateTime(acc.last_login_at) : null} />
                  <Detail label={t("language")} value={acc ? (acc.preferred_language === "te" ? "తెలుగు" : "English") : null} />
                </dl>
              </section>
            </div>
            <p className="pp-note"><Icon name="info" size={16} />{t("profile.updateNote")}</p>
          </>
        )}
      </PageState>
    </div>
  );
}
export default MyProfilePage;
