import { Link } from "react-router-dom";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import { PageHead, PageState, reviewStatusKey, reviewTone, aiReportKey } from "./portalHelpers";

// "history" mode: oral screening history with Medical Officer review status.
// "reports" mode: the same screenings listed by AI screening report availability.
function MyScreeningsPage(props) {
  const { t } = useLang();
  const list = useFetch("/patient-portal/screenings");
  const imageReplacements = useFetch("/patient-portal/image-replacements");
  const reports = props.mode === "reports";
  const rows = list.data || [];
  const replacementRows = imageReplacements.data || [];

  return (
    <div>
      <PageHead title={reports ? t("pnav.reports") : t("pnav.screenings")} subtitle={reports ? t("reports.subtitle") : t("scr.subtitle")} />
      {reports && <div className="alert alert-info"><Icon name="info" size={18} /><p>{t("reports.aiNotice")}</p></div>}
      <PageState loading={list.loading || (!reports && imageReplacements.loading)}
        error={list.error || (!reports && imageReplacements.error)}
        onRetry={function () { list.reload(); if (!reports) imageReplacements.reload(); }}>
        {rows.length === 0 ? (
          <div className="card">
            <EmptyState icon={reports ? "fileText" : "clipboard"} title={reports ? t("reports.none") : t("scr.none")} text={t("scr.noneText")}
              actionTo="/patient/book" actionLabel={t("pnav.book")} actionIcon="calendarPlus" />
          </div>
        ) : (
          <div className="pp-list">
            {rows.map(function (s) {
              const rk = reviewStatusKey(s);
              const ak = aiReportKey(s);
              return (
                <div key={s.id} className="pp-item">
                  <span className="pp-item-icon"><Icon name={reports ? "fileText" : "clipboard"} size={20} /></span>
                  <div className="pp-item-body">
                    <p className="pp-item-title">{t("scr.screeningOn", { date: formatDate(s.screening_date) })}</p>
                    <p className="pp-item-meta">
                      {reports ? (
                        <span><StatusBadge value={ak === "aiReport.available" ? "SUCCESS" : ak === "aiReport.failed" ? "FAILED" : "PENDING"} label={t(ak)} /></span>
                      ) : (
                        <>
                          <span><Icon name="camera" size={14} />{t("scr.photos", { n: s.image_count })}</span>
                          <span><StatusBadge value={reviewTone(rk)} label={t(rk)} /></span>
                          {s.referred && <span><Icon name="referral" size={14} />{t("scr.referred")}</span>}
                        </>
                      )}
                    </p>
                    {!reports && s.reviewed_by && <p className="pp-item-text">{t("scr.reviewedBy", { name: s.reviewed_by, date: formatDate(s.reviewed_at) })}</p>}
                    {reports && <p className="pp-item-text">{t(ak + "Text")}</p>}
                    {!reports && replacementRows.filter(function (request) { return request.screening_id === s.id; }).map(function (request) {
                      const reason = request.reason === "OTHER" ? request.other_reason : t("imgReplace.reason." + request.reason);
                      const needsRetake = ["IMAGE_REQUESTED", "ANOTHER_IMAGE_REQUIRED"].includes(request.status);
                      return (
                        <section className="alert alert-info patient-photo-request" key={request.id}>
                          <div>
                            <strong>{t(needsRetake ? "imgReplace.photoRetakeRequested" : "imgReplace.status." + request.status)}</strong>
                            <p>{t("scr.screeningOn", { date: formatDate(request.screening_date) })}</p>
                            <p>{t("imgReplace.currentStatus")}: {t("imgReplace.status." + request.status)}
                              {request.status === "REPLACEMENT_SUBMITTED" && " · " + t("imgReplace.underReview")}</p>
                            <p>{t("imgReplace.requestingDoctor")}: {request.requesting_doctor_name}</p>
                            <p>{t("imgReplace.requestReason")}: {reason}</p>
                            <p>{t("imgReplace.requestDate")}: {formatDateTime(request.request_date || request.created_at)}</p>
                          </div>
                          <Link className="btn btn-primary" to={"/patient/image-replacements/" + request.id}>
                            <Icon name="camera" size={16} />{t(needsRetake ? "imgReplace.retakePhoto" : "imgReplace.viewRequest")}
                          </Link>
                        </section>
                      );
                    })}
                  </div>
                  <div className="pp-item-actions">
                    <Link className="btn btn-outline btn-sm" to={"/patient/screenings/" + s.id}>{reports ? t("reports.view") : t("scr.viewDetails")}<Icon name="chevronRight" size={16} /></Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PageState>
    </div>
  );
}
export default MyScreeningsPage;
