import { useLang } from "../translations/LanguageContext";
import "./StatusBadge.css";
// Coloured pill for any status value. Text is translated ("st.<VALUE>"); pass label to override it.
const COLORS = {
  green: ["COMPLETED","REVIEWED","SUCCESS","DONE","CONFIRMED","CLINICIAN_REVIEWED","REPORT_RECEIVED","ACCEPTABLE","ACCEPTED","CLOSED","ACTIVE","SENT","NO_SUSPICIOUS_FINDING","STARTED"],
  red: ["URGENT","FAILED","MISSED","CANCELLED","POOR","HIGH","UNREACHABLE","RECAPTURE_REQUESTED","INACTIVE","LOST_CONTACT","IMAGE_INSUFFICIENT","LOST_TO_FOLLOW_UP","SUSPICIOUS_FOR_REVIEW"],
  amber: ["SUBMITTED","PENDING","REQUESTED","RESCHEDULED","DEFERRED","REPORT_PENDING","MEDIUM","IN_PROGRESS","OPEN","UNDER_REVIEW","SKIPPED","INDETERMINATE"],
};
function StatusBadge(props) {
  const { tv } = useLang();
  let tone = "blue";
  Object.keys(COLORS).forEach(function (k) { if (COLORS[k].includes(props.value)) tone = k; });
  return <span className={"badge badge-" + tone}>{props.label || tv("st", props.value)}</span>;
}
export default StatusBadge;
