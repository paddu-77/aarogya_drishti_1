import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import Modal from "../components/Modal";
import PatientForm from "../components/PatientForm";
import Icon from "../components/Icon";
import { cachePatients } from "../services/offlineStore";
import { pendingPatients, subscribe } from "../services/syncEngine";
import "./PatientsPage.css";

function PatientsPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [patients, setPatients] = useState([]);
  const [search, setSearch] = useState("");
  const [village, setVillage] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(null); // null = closed, {} = new, patient = edit
  const [message, setMessage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [offlinePatients, setOfflinePatients] = useState([]);
  const canEdit = user.role === "HEALTH_WORKER" || user.role === "MEDICAL_OFFICER";

  function load() {
    setLoading(true);
    const params = { search: search || undefined, village: village || undefined, active: showInactive ? "all" : undefined };
    api.get("/patients", { params: params })
      .then(function (r) { setPatients(r.data); cachePatients(r.data).catch(function () {}); })
      .catch(function (e) { setMessage({ error: e }); })
      .finally(function () { setLoading(false); });
  }
  useEffect(load, [village, showInactive]);
  useEffect(function () {
    if (params.get("register") === "1" && canEdit) {
      setEditing({});
      params.delete("register");
      setParams(params, { replace: true });
    }
  }, [params, canEdit, setParams]);

  // Keep the local outbox view and PostgreSQL-backed patient list fresh after synchronization.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(function () {
    if (!canEdit) return undefined;
    function refresh() {
      pendingPatients().then(setOfflinePatients).catch(function () {});
    }
    function onSyncComplete() { loadRef.current(); refresh(); }
    refresh();
    const unsubscribe = subscribe(refresh);
    window.addEventListener("aarogya:sync-complete", onSyncComplete);
    return function () {
      unsubscribe();
      window.removeEventListener("aarogya:sync-complete", onSyncComplete);
    };
  }, []);

  async function deactivate(p) {
    if (!window.confirm(t("pat.deactivateConfirm", { name: p.full_name }))) return;
    try { await api.delete("/patients/" + p.id); setMessage({ key: "pat.deactivated" }); load(); }
    catch (e) { setMessage({ error: e }); }
  }

  const villages = Array.from(new Set(patients.map(function (p) { return p.village; })));

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("patients")}</h1><p>{t("pat.records", { n: patients.length })}</p></div>
        {canEdit && <button className="btn btn-primary" onClick={function () { setEditing({}); }}><Icon name="plus" size={16} />{t("addPatient")}</button>}
      </div>
      <form className="toolbar registry-filters" onSubmit={function (e) { e.preventDefault(); load(); }}>
        <input placeholder={t("searchPatientHint")} value={search} onChange={function (e) { setSearch(e.target.value); }} />
        <select value={village} onChange={function (e) { setVillage(e.target.value); }}><option value="">{t("village")}: {t("all")}</option>{villages.map(function (v) { return <option key={v}>{v}</option>; })}</select>
        <label className="check-row"><input type="checkbox" checked={showInactive} onChange={function (e) { setShowInactive(e.target.checked); }} /> {t("pat.showDeactivated")}</label>
        <button className="btn btn-outline">{t("search")}</button>
      </form>
      {message && <p className={message.error ? "error-text" : "success-text"}>{message.error ? errorMessage(message.error, t) : t(message.key, message.vars)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("patientId")}</th><th>{t("patientName")}</th><th>{t("age")}</th><th>{t("gender")}</th><th>{t("mobile")}</th><th>{t("village")}</th><th>{t("phc")}</th><th>{t("actions")}</th></tr></thead>
          <tbody>
            {offlinePatients.map(function (p) {
              return (
                <tr key={p.client_uuid}>
                  <td><span className="chip">{p._jobStatus === "conflict" ? t("off.status.conflict") : p._jobStatus === "failed" ? t("off.status.failed") : t("off.pendingSync")}</span></td>
                  <td>{p.full_name}</td><td>{p.age || "-"}</td><td>{tv("gender", p.gender)}</td><td>{p.mobile}</td><td>{p.village}</td><td>{p.phc || "-"}</td>
                  <td className="row-actions"><Link className="btn btn-ghost btn-sm" to="/sync">{t("syncCenter")}</Link></td>
                </tr>
              );
            })}
            {patients.map(function (p) {
              return (
                <tr key={p.id} className={p.is_active ? "" : "row-inactive"}>
                  <td><strong>{p.patient_code}</strong></td><td>{p.full_name}{!p.is_active && " (" + t("st.INACTIVE") + ")"}</td><td>{p.age || "-"}</td><td>{tv("gender", p.gender)}</td><td>{p.mobile}</td><td>{p.village}</td><td>{p.phc || "-"}</td>
                  <td className="row-actions">
                    <Link className="btn btn-ghost btn-sm" to={"/patients/" + p.id}>{t("view")}</Link>
                    {canEdit && <button className="btn btn-ghost btn-sm" onClick={function () { setEditing(p); }}>{t("edit")}</button>}
                    {canEdit && p.is_active && <button className="btn btn-danger btn-sm" onClick={function () { deactivate(p); }}>{t("deactivate")}</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && patients.length === 0 && offlinePatients.length === 0 && (
          <div className="empty">{t("noData")}{canEdit && <div style={{ marginTop: 12 }}><button className="btn btn-primary" onClick={function () { setEditing({}); }}><Icon name="plus" size={16} />{t("addPatient")}</button></div>}</div>
        )}
        {loading && <div className="empty">{t("loading")}</div>}
      </div>
      {editing && (
        <Modal title={editing.id ? t("editPatient") : t("addPatient")} wide onClose={function () { setEditing(null); }}>
          <PatientForm patient={editing.id ? editing : null} onCancel={function () { setEditing(null); }}
            onSaved={function (p) {
              setEditing(null);
              if (p._offline) { setMessage({ key: "off.patientSavedOffline" }); pendingPatients().then(setOfflinePatients).catch(function () {}); return; }
              setMessage({ key: "pat.saved", vars: { code: p.patient_code } }); load();
            }} />
        </Modal>
      )}
    </div>
  );
}
export default PatientsPage;
