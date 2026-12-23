import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import { collectStaffAlerts } from "../services/staffAlerts";

function StaffAlertsPage() {
  const { user } = useAuth();
  const { t } = useLang();
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState(null);

  function load() {
    setError(null);
    collectStaffAlerts(api, user).then(setNotes).catch(function (e) { setError(e); });
  }
  useEffect(load, [user.role, user.id]);

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("alert.title")}</h1><p>{t("alert.lead")}</p></div>
        <button type="button" className="btn btn-outline" onClick={load}><Icon name="refresh" size={16} />{t("retry")}</button>
      </div>
      {error && <p className="error-text">{errorMessage(error, t)}</p>}
      {!notes && !error && <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>}
      {notes && notes.length === 0 && <EmptyState icon="bell" title={t("alert.empty")} />}
      {notes && notes.length > 0 && (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {notes.map(function (n, i) {
            return (
              <Link key={i} to={n.to} className="btn btn-ghost" style={{ justifyContent: "flex-start" }}>
                <Icon name="bell" size={16} />{t(n.key, { n: n.n })}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
export default StaffAlertsPage;
