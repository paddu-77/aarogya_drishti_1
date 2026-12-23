import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import ReferralForm from "../components/ReferralForm";
import { formatDate } from "../services/labels";
import Icon from "../components/Icon";
import "./ReferralsPage.css";

const REF_STATUSES = ["CREATED", "ACCEPTED", "IN_PROGRESS", "COMPLETED", "CLOSED"];

function ReferralsPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [referrals, setReferrals] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [escalatedOnly, setEscalatedOnly] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [creating, setCreating] = useState(false);
  const [patients, setPatients] = useState([]);
  const [patientId, setPatientId] = useState("");

  function load() {
    setError(null);
    api.get("/referrals", { params: { search: search || undefined, status: status || undefined, priority: priority || undefined, overdue: overdueOnly ? "1" : undefined, escalated: escalatedOnly ? "1" : undefined } })
      .then(function (r) { setReferrals(r.data); }).catch(function (e) { setError(e); });
  }
  useEffect(load, [status, priority, overdueOnly, escalatedOnly]);

  function openCreate() {
    api.get("/patients").then(function (r) { setPatients(r.data); }).catch(function () {});
    setPatientId(""); setCreating(true);
  }

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("referrals")}</h1><p>{user.role === "SPECIALIST" ? t("refs.assignedToYou") : t("refs.count", { n: referrals.length })}</p></div>
        {user.role === "MEDICAL_OFFICER" && <button className="btn btn-primary" onClick={openCreate}><Icon name="plus" size={16} />{t("refs.new")}</button>}
      </div>
      <form className="toolbar" onSubmit={function (e) { e.preventDefault(); load(); }}>
        <input placeholder={t("refs.searchHint")} value={search} onChange={function (e) { setSearch(e.target.value); }} />
        <select value={status} onChange={function (e) { setStatus(e.target.value); }}><option value="">{t("status")}: {t("all")}</option>{REF_STATUSES.map(function (s) { return <option key={s} value={s}>{tv("st", s)}</option>; })}</select>
        <select value={priority} onChange={function (e) { setPriority(e.target.value); }}><option value="">{t("rd.priority")}: {t("all")}</option>{["LOW", "MEDIUM", "HIGH", "URGENT"].map(function (p) { return <option key={p} value={p}>{tv("priority", p)}</option>; })}</select>
        <label className="check-row refs-toggle"><input type="checkbox" checked={overdueOnly} onChange={function (e) { setOverdueOnly(e.target.checked); }} />{t("wf.refs.overdueOnly")}</label>
        <label className="check-row refs-toggle"><input type="checkbox" checked={escalatedOnly} onChange={function (e) { setEscalatedOnly(e.target.checked); }} />{t("wf.refs.escalatedOnly")}</label>
        <button className="btn btn-outline">{t("search")}</button>
      </form>
      {error && <p className="error-text" role="alert">{errorMessage(error, t)}</p>}
      {message && <p className="success-text">{t(message.key, message.vars)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("refs.id")}</th><th>{t("patientName")}</th><th>{t("book.hospital")}</th><th>{t("rd.specialty")}</th><th>{t("ref.specialist")}</th><th>{t("rd.priority")}</th><th>{t("date")}</th><th>{t("wf.rd.dueBy")}</th><th>{t("status")}</th><th></th></tr></thead>
          <tbody>
            {referrals.map(function (r) {
              const escalated = r.escalated_at && !["COMPLETED", "CLOSED"].includes(r.status);
              return (
                <tr key={r.id} className={r.is_overdue ? "refs-overdue" : ""}>
                  <td>#{r.id}</td><td><strong>{r.full_name}</strong><br /><small className="muted">{r.patient_code}</small></td><td>{r.hospital_name}</td><td>{tv("specialty", r.specialty)}</td>
                  <td>{r.specialist_name || <span className="muted">{t("ref.toBeAssigned")}</span>}</td><td><StatusBadge value={r.priority} label={tv("priority", r.priority)} /></td><td>{formatDate(r.referral_date)}</td>
                  <td>{formatDate(r.due_by)}</td>
                  <td><div className="refs-badges"><StatusBadge value={r.status} />{r.pending_image_replacements > 0 && <span className="badge badge-amber">{t("imgReplace.pendingReview", { n: r.pending_image_replacements })}</span>}{r.is_overdue && <span className="badge badge-red">{t("wf.overdue")}</span>}{escalated && <span className="badge badge-amber" title={r.escalation_note || ""}>{t("wf.escalated")}</span>}</div></td>
                  <td><Link className="btn btn-ghost btn-sm" to={"/referrals/" + r.id}>{t("view")}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {referrals.length === 0 && <div className="empty">{t("noData")}</div>}
      </div>
      {creating && (
        <Modal title={t("refs.new")} wide onClose={function () { setCreating(false); }}>
          <label className="field">{t("selectPatient")} *
            <select value={patientId} onChange={function (e) { setPatientId(e.target.value); }}>
              <option value="">--</option>{patients.map(function (p) { return <option key={p.id} value={p.id}>{p.patient_code} – {p.full_name}</option>; })}
            </select>
          </label>
          {patientId ? <ReferralForm patientId={patientId} onCancel={function () { setCreating(false); }} onSaved={function (r) { setCreating(false); setMessage({ key: "refs.created", vars: { id: r.id } }); load(); }} /> : <p className="muted">{t("choosePatientFirst")}</p>}
        </Modal>
      )}
    </div>
  );
}
export default ReferralsPage;
