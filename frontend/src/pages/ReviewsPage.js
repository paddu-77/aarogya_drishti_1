import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import StatCard from "../components/StatCard";
import StatusBadge from "../components/StatusBadge";
import { formatDateTime } from "../services/labels";
import "./ReviewsPage.css";

// Medical Officer dashboard: pending / reviewed / urgent cases
const TABS = [
  { key: "pending", label: "rev.tabPending", status: "SUBMITTED,UNDER_REVIEW" },
  { key: "reviewed", label: "rev.tabReviewed", status: "REVIEWED,REFERRED" },
  { key: "other", label: "rev.tabOther", status: "DEFERRED,RECAPTURE_REQUESTED" },
  { key: "all", label: "all", status: "" },
];

function ReviewsPage() {
  const { t } = useLang();
  const [all, setAll] = useState([]);
  const [tab, setTab] = useState("pending");
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);

  useEffect(function () {
    function load() {
      api.get("/screenings").then(function (r) { setAll(r.data); setError(null); }).catch(function (e) { setError(e); });
    }
    load();
    window.addEventListener("aarogya:sync-complete", load);
    return function () { window.removeEventListener("aarogya:sync-complete", load); };
  }, []);

  function inTab(s, key) {
    const tb = TABS.find(function (x) { return x.key === key; });
    return !tb.status || tb.status.split(",").includes(s.status);
  }
  const list = all.filter(function (s) {
    return inTab(s, tab) && (!search || (s.full_name + s.patient_code + s.village).toLowerCase().includes(search.toLowerCase()));
  });
  const urgent = all.filter(function (s) { return s.is_urgent; }).length;

  return (
    <div>
      <div className="page-head"><div><h1>{t("reviews")}</h1><p>{t("rev.subtitle")}</p></div></div>
      <div className="grid-stats">
        <StatCard icon="clock" tone="amber" label={t("rev.pendingCases")} value={all.filter(function (s) { return inTab(s, "pending"); }).length} />
        <StatCard icon="checkCircle" label={t("rev.reviewedCases")} value={all.filter(function (s) { return inTab(s, "reviewed"); }).length} />
        <StatCard icon="alert" tone="red" label={t("rev.urgentCases")} value={urgent} />
        <StatCard icon="refresh" tone="blue" label={t("rev.tabOther")} value={all.filter(function (s) { return inTab(s, "other"); }).length} />
      </div>
      <div className="tabs" role="group">
        {TABS.map(function (x) { return <button key={x.key} className={tab === x.key ? "on" : ""} aria-pressed={tab === x.key} onClick={function () { setTab(x.key); }}>{t(x.label)}</button>; })}
      </div>
      <div className="toolbar"><input placeholder={t("search")} value={search} onChange={function (e) { setSearch(e.target.value); }} /></div>
      {error && <p className="error-text">{errorMessage(error, t)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("rev.case")}</th><th>{t("patientName")}</th><th>{t("village")}</th><th>{t("date")}</th><th>{t("rev.photos")}</th><th>{t("rev.ai")}</th><th>{t("status")}</th><th></th></tr></thead>
          <tbody>
            {list.map(function (s) {
              return (
                <tr key={s.id} className={s.is_urgent ? "row-urgent" : ""}>
                  <td>#{s.id}</td><td><strong>{s.full_name}</strong><br /><small className="muted">{s.patient_code}</small></td><td>{s.village}</td>
                  <td>{formatDateTime(s.screening_date)}</td><td>{s.image_count}</td><td>{s.ai_status ? <StatusBadge value={s.ai_status} /> : "-"}</td>
                  <td><StatusBadge value={s.status} />{s.is_urgent && <> <StatusBadge value="URGENT" /></>}
                    {s.pending_image_replacements > 0 && <p className="alert alert-info">{t("imgReplace.pendingReview", { n: s.pending_image_replacements })}</p>}
                  </td>
                  <td><Link className="btn btn-primary btn-sm" to={"/cases/" + s.id}>{inTab(s, "pending") ? t("rev.review") : t("view")}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.length === 0 && <div className="empty">{t("noData")}</div>}
      </div>
    </div>
  );
}
export default ReviewsPage;
