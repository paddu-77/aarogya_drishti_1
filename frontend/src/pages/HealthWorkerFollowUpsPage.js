import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import { formatDate } from "../services/labels";

function HealthWorkerFollowUpsPage() {
  const { t, tv } = useLang();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(function () {
    setLoading(true);
    setError(null);
    api.get("/navigation/health-worker-tasks")
      .then(function (response) { setRows(response.data); })
      .catch(function (err) { setError(err); })
      .finally(function () { setLoading(false); });
  }, []);

  useEffect(load, [load]);

  return (
    <div>
      <div className="page-head"><div><h1>{t("followupTasks")}</h1><p>{t("followupReadOnly")}</p></div></div>
      {error && <div className="card error-text" role="alert">{errorMessage(error, t)} <button className="btn btn-ghost btn-sm" onClick={load}>{t("retry")}</button></div>}
      {loading ? <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t("patientName")}</th><th>{t("patientId")}</th><th>{t("taskType")}</th><th>{t("date")}</th><th>{t("status")}</th><th></th></tr></thead>
            <tbody>{rows.map(function (row) {
              return <tr key={row.id}>
                <td>{row.full_name}</td>
                <td>{row.patient_code}</td>
                <td>{tv("task", row.task_type)}</td>
                <td>{formatDate(row.due_date)}</td>
                <td><StatusBadge value={row.status} label={tv("st", row.status)} /></td>
                <td><Link className="btn btn-ghost btn-sm" to={"/patients/" + row.patient_id}>{t("view")}</Link></td>
              </tr>;
            })}</tbody>
          </table>
          {rows.length === 0 && !error && <div className="empty">{t("noData")}</div>}
        </div>
      )}
    </div>
  );
}

export default HealthWorkerFollowUpsPage;
