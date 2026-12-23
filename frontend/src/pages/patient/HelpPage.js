import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import Icon from "../../components/Icon";
import { PageHead } from "./portalHelpers";

const FAQ = ["book", "report", "ai", "update", "privacy", "language"];

// Help and support: real phone numbers only (tel: links), plus the patient's own PHC from their record
function HelpPage() {
  const { t } = useLang();
  const me = useFetch("/patient-portal/me");
  const phc = me.data && me.data.patient.phc;

  return (
    <div>
      <PageHead title={t("help.title")} subtitle={t("help.subtitle")} />
      <section className="card">
        <h2 className="pp-section-title"><Icon name="phone" size={18} />{t("help.contactUs")}</h2>
        <div className="pp-contacts">
          <a className="pp-contact" href="tel:104">
            <span className="pp-item-icon"><Icon name="phone" size={20} /></span>
            <span><strong>104</strong><small>{t("help.healthHelpline")}</small></span>
          </a>
          <a className="pp-contact" href="tel:108">
            <span className="pp-item-icon"><Icon name="ambulance" size={20} /></span>
            <span><strong>108</strong><small>{t("help.emergency")}</small></span>
          </a>
          <div className="pp-contact">
            <span className="pp-item-icon"><Icon name="mapPin" size={20} /></span>
            <span><strong>{phc || t("help.yourPhc")}</strong><small>{t("help.phcText")}</small></span>
          </div>
          <div className="pp-contact">
            <span className="pp-item-icon"><Icon name="users" size={20} /></span>
            <span><strong>{t("help.ashaTitle")}</strong><small>{t("help.ashaText")}</small></span>
          </div>
        </div>
        <p className="pp-note"><Icon name="alert" size={16} />{t("help.emergencyNote")}</p>
      </section>
      <section className="card pp-faq">
        <h2 className="pp-section-title"><Icon name="help" size={18} />{t("help.faq")}</h2>
        {FAQ.map(function (k) {
          return <details key={k}><summary>{t("faq." + k + ".q")}</summary><p>{t("faq." + k + ".a")}</p></details>;
        })}
      </section>
    </div>
  );
}
export default HelpPage;
