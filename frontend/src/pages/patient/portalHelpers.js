import { errorMessage } from "../../services/api";
import { useLang } from "../../translations/LanguageContext";
import Icon from "../../components/Icon";

// Shows a loading indicator or a translated error before the page content is available
export function PageState(props) {
  const { t } = useLang();
  if (props.error) {
    return (
      <div className="alert alert-error" role="alert">
        <Icon name="alert" size={18} />
        <div><p>{errorMessage(props.error, t)}</p>{props.onRetry && <button className="link-btn" onClick={props.onRetry}>{t("retry")}</button>}</div>
      </div>
    );
  }
  if (props.loading) return <div className="loading-state" role="status"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
  return props.children;
}

export function PageHead(props) {
  return (
    <div className="pp-page-head">
      <div><h1>{props.title}</h1>{props.subtitle && <p>{props.subtitle}</p>}</div>
      {props.children}
    </div>
  );
}

// Patient-friendly Medical Officer review status for a screening row
export function reviewStatusKey(s) {
  if (!s.review_decision) return s.status === "DRAFT" ? "review.inProgress" : "review.awaiting";
  if (s.review_decision === "RECAPTURE") return "review.recapture";
  if (s.review_decision === "DEFER") return "review.deferred";
  return "review.done";
}
export function reviewTone(key) {
  return { "review.done": "COMPLETED", "review.awaiting": "PENDING", "review.inProgress": "PENDING", "review.recapture": "POOR", "review.deferred": "DEFERRED" }[key];
}

// AI report availability for a screening row
export function aiReportKey(s) {
  if (!s.ai_count) return "aiReport.notRun";
  if (!s.review_decision) return "aiReport.pendingReview";
  if (!s.ai_success_count) return "aiReport.failed";
  return "aiReport.available";
}

// Horizontal progress through ordered stages, e.g. referral or biopsy status
export function Steps(props) {
  const { tv } = useLang();
  const index = props.stages.indexOf(props.current);
  return (
    <ol className="pp-steps">
      {props.stages.map(function (s, i) {
        const cls = i < index ? "done" : i === index ? "current" : "";
        return <li key={s} className={cls} aria-current={i === index ? "step" : undefined}>{tv("st", s)}</li>;
      })}
    </ol>
  );
}

export const ACTIVE_APPOINTMENT = ["REQUESTED", "CONFIRMED", "RESCHEDULED"];
export const REFERRAL_STAGES = ["CREATED", "ACCEPTED", "IN_PROGRESS", "COMPLETED", "CLOSED"];
export const INVESTIGATION_STAGES = ["ADVISED", "SCHEDULED", "SAMPLE_COLLECTED", "REPORT_PENDING", "REPORT_RECEIVED", "CLINICIAN_REVIEWED"];
export function dateOnly(value) { return String(value || "").slice(0, 10); }
export function todayIso() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
