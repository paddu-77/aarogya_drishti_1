import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import { formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./AuditLogPage.css";

// District Administrator: audit trail of logins and record changes.
// Patient-portal actions show only the account number, never the patient's identity.
function AuditLogPage() {
  const { t, tv } = useLang();
  const [filters, setFilters] = useState({ actor: "", action: "", from: "", to: "" });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true); setError(null);
    const params = {};
    Object.keys(filters).forEach(function (k) { if (filters[k]) params[k] = filters[k]; });
    api.get("/dashboard/audit", { params: params })
      .then(function (r) { setData(r.data); })
      .catch(function (e) { setError(e); })
      .finally(function () { setLoading(false); });
  }
  useEffect(load, [filters]);

  function set(name, value) { setFilters(Object.assign({}, filters, { [name]: value })); }

  function actor(e) {
    if (e.user_id) return e.user_name + " (" + t(e.user_role) + ")";
    if (e.patient_account_id) return t("audit.patientAccount", { id: e.patient_account_id });
    return t("audit.system");
  }

  function exportCsv() {
    const rows = [["time", "actor", "action", "entity", "entity_id"]].concat(data.events.map(function (e) {
      return [new Date(e.created_at).toISOString(), e.user_id ? e.user_name + " (" + e.user_role + ")" : e.patient_account_id ? "Patient account #" + e.patient_account_id : "System", e.action, e.entity, e.entity_id || ""];
    }));
    const csv = rows.map(function (r) { return r.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(","); }).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "aarogya-drishti-audit-log.csv";
    link.click();
  }

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("auditLogs")}</h1><p>{t("audit.subtitle")}</p></div>
        <button className="btn btn-primary" onClick={exportCsv} disabled={!data || !data.events.length}><Icon name="download" size={16} />{t("exportCsv")}</button>
      </div>
      <div className="toolbar">
        <select value={filters.actor} onChange={function (e) { set("actor", e.target.value); }} aria-label={t("audit.actor")}>
          <option value="">{t("audit.allActors")}</option>
          <option value="staff">{t("audit.staffOnly")}</option>
          <option value="patient">{t("audit.patientsOnly")}</option>
        </select>
        <select value={filters.action} onChange={function (e) { set("action", e.target.value); }} aria-label={t("audit.action")}>
          <option value="">{t("audit.allActions")}</option>
          {data && data.actions.map(function (a) { return <option key={a} value={a}>{tv("action", a)}</option>; })}
        </select>
        <label className="audit-date">{t("audit.from")}<input type="date" value={filters.from} onChange={function (e) { set("from", e.target.value); }} /></label>
        <label className="audit-date">{t("audit.to")}<input type="date" value={filters.to} onChange={function (e) { set("to", e.target.value); }} /></label>
      </div>
      {error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(error, t)}</p></div>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("audit.time")}</th><th>{t("audit.actor")}</th><th>{t("audit.action")}</th><th>{t("audit.record")}</th></tr></thead>
          <tbody>
            {data && data.events.map(function (e) {
              return (
                <tr key={e.id}>
                  <td>{formatDateTime(e.created_at)}</td>
                  <td>{actor(e)}</td>
                  <td><span className="chip">{tv("action", e.action)}</span></td>
                  <td>{tv("entity", e.entity)}{e.entity_id ? " #" + e.entity_id : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {loading && <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>}
        {!loading && data && data.events.length === 0 && <div className="empty">{t("noData")}</div>}
      </div>
    </div>
  );
}
export default AuditLogPage;
