import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import SecureImage from "../components/SecureImage";
import { useLang } from "../translations/LanguageContext";
import AiResultView from "../components/AiResultView";
import Icon from "../components/Icon";
import "./AiResultsPage.css";

const STATUSES = ["SUCCESS", "FAILED", "SKIPPED"];
const OUTCOMES = ["SUSPICIOUS_FOR_REVIEW", "INDETERMINATE", "IMAGE_INSUFFICIENT", "NO_SUSPICIOUS_FINDING", "FAILED"];

// Lists every AI analysis stored in PostgreSQL (exact API responses)
function AiResultsPage() {
  const { t, tv } = useLang();
  const [analyses, setAnalyses] = useState([]);
  const [status, setStatus] = useState("");
  const [outcome, setOutcome] = useState("");
  const [search, setSearch] = useState("");
  const [configured, setConfigured] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(function () {
    api.get("/screenings/ai/status").then(function (r) { setConfigured(r.data.configured); }).catch(function () {});
    api.get("/screenings/ai/analyses")
      .then(function (r) { setAnalyses(r.data); })
      .catch(function (e) { setError(e); })
      .finally(function () { setLoading(false); });
  }, []);

  const list = analyses.filter(function (a) {
    if (status && a.status !== status) return false;
    if (outcome && (a.outcome || (a.structured_output && a.structured_output.outcome)) !== outcome) return false;
    const text = (a.full_name + " " + a.patient_code).toLowerCase();
    return !search || text.includes(search.toLowerCase());
  });

  return (
    <div>
      <div className="page-head"><div><h1>{t("aiResults")}</h1>
        <p>{t("ai.count", { n: list.length })} · {configured === null ? "…" : configured ? t("ai.configured") : t("ai.notConfigured")}</p></div></div>
      <div className="toolbar">
        <input placeholder={t("ai.searchPatient")} value={search} onChange={function (e) { setSearch(e.target.value); }} />
        <select value={status} onChange={function (e) { setStatus(e.target.value); }}>
          <option value="">{t("status")}: {t("all")}</option>
          {STATUSES.map(function (s) { return <option key={s} value={s}>{tv("st", s)}</option>; })}
        </select>
        <select value={outcome} onChange={function (e) { setOutcome(e.target.value); }} aria-label={t("ins.aiOutcome")}>
          <option value="">{t("ins.aiOutcome")}: {t("all")}</option>
          {OUTCOMES.map(function (o) { return <option key={o} value={o}>{tv("aiout", o)}</option>; })}
        </select>
      </div>
      {error && <p className="error-text">{errorMessage(error, t)}</p>}
      {loading && <div className="empty">{t("loading")}</div>}
      {!loading && list.length === 0 && <div className="card empty">{t("noData")}</div>}
      <div className="ai-grid">
        {list.map(function (a) {
          return (
            <div key={a.id} className="card ai-card">
              {a.image_id && <SecureImage resource={"image:" + a.image_id} alt={t("ai.oralPhoto")} />}
              <div className="ai-card-body">
                <div className="ai-card-title"><strong>{a.full_name}</strong><span className="muted">{a.patient_code}</span></div>
                <div className="ai-card-site">
                  <Icon name="mapPin" size={15} />
                  <span>{a.body_site ? tv("site", a.body_site) : t("ins.caseNoSite")}{a.oral_view ? " · " + t(a.oral_view) : ""}</span>
                </div>
                <AiResultView analysis={a} />
                <Link className="btn btn-outline btn-sm" to={"/cases/" + a.screening_id}>{t("ai.viewCase", { id: a.screening_id })}</Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export default AiResultsPage;
