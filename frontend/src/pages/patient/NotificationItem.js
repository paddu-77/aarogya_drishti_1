import { Link } from "react-router-dom";
import { useLang } from "../../translations/LanguageContext";
import { formatDate, formatDateTime } from "../../services/labels";
import Icon from "../../components/Icon";

// The API sends a type code + params; the text is built here in the selected language.
const ICONS = { APPOINTMENT: "calendar", SCREENING: "clipboardCheck", REFERRAL: "referral", INVESTIGATION: "flask", FOLLOW: "clock" };
const LINKS = { APPOINTMENT: "/patient/appointments", SCREENING: "/patient/screenings", REFERRAL: "/patient/referrals", INVESTIGATION: "/patient/diagnostics", FOLLOW: "/patient/follow-ups" };

function NotificationItem(props) {
  const { t, tv } = useLang();
  const n = props.item;
  const isImageReplacement = n.type.startsWith("IMAGE_REPLACEMENT_");
  if (isImageReplacement) {
    const p = n.params || {};
    const status = p.status || n.type.slice("IMAGE_REPLACEMENT_".length);
    const title = status === "IMAGE_REQUESTED" ? t("imgReplace.notificationTitle")
      : status === "ANOTHER_IMAGE_REQUIRED" ? t("imgReplace.anotherNotificationTitle")
        : status === "IMAGE_ACCEPTED" ? t("imgReplace.acceptedNotificationTitle") : t("imgReplace.submittedNotificationTitle");
    const reason = p.reason === "OTHER" && p.other_reason ? p.other_reason : t("imgReplace.reason." + p.reason);
    return (
      <Link to={"/patient/image-replacements/" + p.request_id} className="pp-item pp-item-link">
        <span className="pp-item-icon"><Icon name="camera" size={18} /></span>
        <div className="pp-item-body">
          <p className="pp-item-title pp-notif-text">{title}</p>
          <p className="pp-item-text">{status === "IMAGE_REQUESTED"
            ? t("imgReplace.notificationText") : t("imgReplace.status." + status)}
            {status === "REPLACEMENT_SUBMITTED" && " · " + t("imgReplace.underReview")}</p>
          {p.requesting_doctor_name && <p className="pp-item-meta">{t("imgReplace.requestingDoctor")}: {p.requesting_doctor_name}</p>}
          {reason && <p className="pp-item-meta">{reason}</p>}
          {p.instructions && <p className="pp-item-text">{p.instructions}</p>}
          <p className="pp-item-meta"><span>{t("imgReplace.currentStatus")}: {t("imgReplace.status." + status)}</span><span>{formatDateTime(n.at)}</span>
            <span className="btn btn-primary btn-sm">{t(["IMAGE_REQUESTED", "ANOTHER_IMAGE_REQUIRED"].includes(status) ? "imgReplace.retakePhoto" : "imgReplace.viewRequest")}</span></p>
        </div>
        <Icon name="chevronRight" size={18} />
      </Link>
    );
  }
  const group = n.type.split("_")[0];
  const p = n.params || {};
  const vars = {
    date: p.date ? formatDate(p.date) : "",
    time: p.time || "",
    hospital: p.hospital || "",
    mode: p.mode ? tv("mode", p.mode) : "",
    specialty: p.specialty ? tv("specialty", p.specialty) : "",
    test: p.test ? tv("inv", p.test) : "",
    task: p.task ? tv("task", p.task) : "",
    decision: p.decision ? tv("decision", p.decision) : "",
  };
  const key = "notif." + n.type;
  let text = t(key, vars);
  if (text === key) text = t("notif.generic", { status: tv("st", n.type.split("_").slice(1).join("_")) });
  return (
    <Link to={LINKS[group] || "/patient"} className="pp-item pp-item-link">
      <span className="pp-item-icon"><Icon name={ICONS[group] || "bell"} size={18} /></span>
      <div className="pp-item-body">
        <p className="pp-item-title pp-notif-text">{text}</p>
        <p className="pp-item-meta"><span>{formatDateTime(n.at)}</span></p>
      </div>
      <Icon name="chevronRight" size={18} />
    </Link>
  );
}
export default NotificationItem;
