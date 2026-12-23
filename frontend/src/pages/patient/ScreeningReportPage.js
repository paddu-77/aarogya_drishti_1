import { Link, useParams } from "react-router-dom";
import SecureImage from "../../components/SecureImage";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import { PageHead, PageState } from "./portalHelpers";

// One screening: what was recorded, the Medical Officer's review and (once reviewed) the AI report.
// The AI report shows only the advisory outcome state and model identity; it is never a diagnosis.
function ScreeningReportPage() {
  const { id } = useParams();
  const { t, tv } = useLang();
  const report = useFetch("/patient-portal/screenings/" + id);
  const d = report.data;
  const released = d ? d.ai_reports.filter(function (a) { return a.released; }) : [];

  return (
    <div>
      <PageHead title={t("rep.title")} subtitle={d ? t("scr.screeningOn", { date: formatDate(d.screening.screening_date) }) : ""}>
        <div className="pp-item-actions">
          <Link className="btn btn-ghost" to="/patient/screenings"><Icon name="chevronLeft" size={16} />{t("back")}</Link>
          {d && <button className="btn btn-outline" onClick={function () { window.print(); }}><Icon name="printer" size={16} />{t("print")}</button>}
        </div>
      </PageHead>
      <PageState loading={report.loading} error={report.error} onRetry={report.reload}>
        {d && (
          <>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="clipboardCheck" size={18} />{t("rep.moReview")}</h2>
              {d.reviews.length === 0 ? (
                <div className="alert alert-info"><Icon name="clock" size={18} /><p>{t("rep.awaitingReview")}</p></div>
              ) : d.reviews.map(function (r, i) {
                return (
                  <div key={i} className="pp-item">
                    <span className="pp-item-icon"><Icon name="stethoscope" size={20} /></span>
                    <div className="pp-item-body">
                      <p className="pp-item-title">{tv("decision", r.decision)} {r.is_urgent && <StatusBadge value="URGENT" />}</p>
                      <p className="pp-item-meta"><span>{t("rep.signedBy", { name: r.signed_name })}</span><span>{formatDateTime(r.signed_at)}</span></p>
                    </div>
                  </div>
                );
              })}
              {d.referrals.length > 0 && (
                <p className="pp-note"><Icon name="referral" size={16} />{t("rep.referredTo", { hospital: d.referrals.map(function (r) { return r.hospital_name; }).join(", ") })} <Link to="/patient/referrals">{t("rep.seeReferral")}</Link></p>
              )}
            </section>

            <section className="card">
              <h2 className="pp-section-title"><Icon name="target" size={18} />{t("rep.aiReport")}</h2>
              {d.ai_reports.length === 0 && <p className="muted">{t("aiReport.notRunText")}</p>}
              {d.ai_reports.length > 0 && !d.ai_reports[0].released && <div className="alert alert-info"><Icon name="lock" size={18} /><p>{t("aiReport.pendingReviewText")}</p></div>}
              {released.map(function (a) {
                return (
                  <div key={a.id} className="pp-item">
                    <span className="pp-item-icon"><Icon name="target" size={20} /></span>
                    <div className="pp-item-body">
                      <p className="pp-item-title">{a.outcome ? <strong>{tv("aiout", a.outcome)}</strong> : <StatusBadge value={a.status} />}{a.oral_view && <span>{t(a.oral_view)}</span>}</p>
                      <p className="pp-item-meta">
                        <span>{formatDateTime(a.created_at)}</span>
                        {(a.provider || a.model_version) && <span>{t("ins.repModel", { provider: a.provider || t("ins.aiNotReported"), version: a.model_version || t("ins.aiNotReported") })}</span>}
                        {a.image_quality && <span>{t("ins.aiImageQuality")}: {tv("st", a.image_quality)}</span>}
                      </p>
                      <p className="ai-disclaimer"><Icon name="info" size={14} /> {a.is_demonstration ? t("co.demoAiBadge") : t("co.aiNotClinical")}</p>
                      {a.status === "FAILED" && <p className="pp-item-text">{t("aiReport.failedText")}</p>}
                    </div>
                  </div>
                );
              })}
            </section>

            <div className="pp-grid-2">
              <section className="card">
                <h2 className="pp-section-title"><Icon name="activity" size={18} />{t("rep.recorded")}</h2>
                <h3 className="pp-section-title pp-subtitle">{t("step2")}</h3>
                {d.habits.length === 0 ? <p className="muted">{t("rep.noneReported")}</p> : (
                  <div className="chips">{d.habits.map(function (h) { return <span key={h.habit} className="chip">{t(h.habit)}{h.duration_years ? " · " + t("rep.years", { n: Number(h.duration_years) }) : ""}</span>; })}</div>
                )}
                <h3 className="pp-section-title pp-subtitle">{t("step3")}</h3>
                {d.symptoms.length === 0 ? <p className="muted">{t("rep.noneReported")}</p> : (
                  <div className="chips">{d.symptoms.map(function (s) { return <span key={s.symptom} className="chip">{t(s.symptom)}{s.duration_weeks ? " · " + t("rep.weeks", { n: s.duration_weeks }) : ""}</span>; })}</div>
                )}
              </section>
              <section className="card">
                <h2 className="pp-section-title"><Icon name="camera" size={18} />{t("rep.photos")}</h2>
                {d.images.length === 0 ? <p className="muted">{t("rep.noPhotos")}</p> : (
                  <div className="pp-photos">
                    {d.images.map(function (img) {
                      return (
                        <figure key={img.id} className="pp-photo">
                          <SecureImage resource={"image:" + img.id} alt={t(img.oral_view)} />
                          <span>{t(img.oral_view)}</span>
                        </figure>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </PageState>
    </div>
  );
}
export default ScreeningReportPage;
