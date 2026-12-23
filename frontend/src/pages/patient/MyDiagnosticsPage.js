import { useState } from "react";
import { errorMessage } from "../../services/api";
import { openSecureFile } from "../../services/files";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import { PageHead, PageState, Steps, INVESTIGATION_STAGES } from "./portalHelpers";

// Diagnostic / biopsy status and reports
function MyDiagnosticsPage() {
  const { t, tv } = useLang();
  const res = useFetch("/patient-portal/investigations");
  const [fileError, setFileError] = useState(null);
  const rows = res.data || [];

  return (
    <div>
      <PageHead title={t("pnav.diagnostics")} subtitle={t("diag.subtitle")} />
      {fileError && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(fileError, t)}</p></div>}
      <PageState loading={res.loading} error={res.error} onRetry={res.reload}>
        {rows.length === 0 ? (
          <div className="card"><EmptyState icon="flask" title={t("diag.none")} text={t("diag.noneText")} /></div>
        ) : (
          <div className="pp-list">
            {rows.map(function (i) {
              return (
                <div key={i.id} className="pp-item">
                  <span className="pp-item-icon"><Icon name="flask" size={20} /></span>
                  <div className="pp-item-body">
                    <p className="pp-item-title">{tv("inv", i.investigation_type)} <StatusBadge value={i.status} /></p>
                    <p className="pp-item-meta">
                      <span><Icon name="clock" size={14} />{t("diag.updated", { date: formatDateTime(i.updated_at) })}</span>
                      {i.sample_collection_date && <span><Icon name="calendar" size={14} />{t("diag.sampleDate", { date: formatDate(i.sample_collection_date) })}</span>}
                    </p>
                    <Steps stages={INVESTIGATION_STAGES} current={i.status} />
                    {!i.result_released && ["REPORT_PENDING", "REPORT_RECEIVED"].includes(i.status) && <p className="pp-note"><Icon name="lock" size={16} />{t("co.resultAwaitingClinician")}</p>}
                    <dl className="pp-details">
                      {i.report_summary && <div><dt>{t("diag.summary")}</dt><dd>{i.report_summary}</dd></div>}
                      {i.doctor_review && <div><dt>{t("diag.doctorReview")}</dt><dd>{i.doctor_review}</dd></div>}
                      {i.next_action && <div><dt>{t("diag.nextAction")}</dt><dd>{i.next_action}</dd></div>}
                    </dl>
                  </div>
                  {i.has_report && (
                    <div className="pp-item-actions">
                      <button className="btn btn-outline btn-sm" onClick={function () { setFileError(null); openSecureFile("report:" + i.id).catch(setFileError); }}>
                        <Icon name="download" size={16} />{t("diag.viewReport")}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </PageState>
    </div>
  );
}
export default MyDiagnosticsPage;
