import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { openSecureFile } from "../services/files";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import { INV_STATUSES, formatDate } from "../services/labels";
import "./DiagnosticsPage.css";

// Diagnostic and biopsy tracking. Pathology results are stored separately from AI analysis.
function DiagnosticsPage() {
  const { user } = useAuth();
  const { t, tv } = useLang();
  const [list, setList] = useState([]);
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const errorText = !error ? "" : typeof error === "string" ? t(error) : errorMessage(error, t);
  const isClinician = user.role === "SPECIALIST" || user.role === "MEDICAL_OFFICER";
  const canUpdate = isClinician || user.role === "NAVIGATOR";

  function load() {
    api.get("/investigations", { params: { status: status || undefined } }).then(function (r) { setList(r.data); }).catch(function (e) { setError(e); });
  }
  useEffect(load, [status]);

  function openEdit(i) {
    setEditing(i); setFile(null); setError(null);
    setForm({ status: i.status, sample_collection_date: i.sample_collection_date ? String(i.sample_collection_date).slice(0, 10) : "", report_summary: i.report_summary || "", doctor_review: i.doctor_review || "", next_action: i.next_action || "" });
  }

  // Status moves forward only; CLINICIAN_REVIEWED is reserved for clinicians (the current status is always listed)
  function statusOptions(i) {
    return INV_STATUSES.slice(Math.max(0, INV_STATUSES.indexOf(i.status))).filter(function (s) { return isClinician || s !== "CLINICIAN_REVIEWED" || s === i.status; });
  }

  async function save(e) {
    e.preventDefault();
    if (file && !["application/pdf", "image/jpeg", "image/png"].includes(file.type)) { setError("diag.errFileType"); return; }
    if (form.status === "CLINICIAN_REVIEWED" && editing.status !== "CLINICIAN_REVIEWED" && !form.doctor_review.trim()) { setError("err.REVIEW_REQUIRED"); return; }
    const data = new FormData();
    Object.keys(form).forEach(function (k) {
      if (!form[k]) return;
      if (k === "status" && form.status === editing.status) return;
      if (k === "doctor_review" && !isClinician) return;
      data.append(k, form[k]);
    });
    if (file) data.append("report", file);
    try { await api.put("/investigations/" + editing.id, data); setEditing(null); setMessage("diag.updatedMsg"); load(); }
    catch (err) { setError(err); }
  }

  function change(e) { setForm(Object.assign({}, form, { [e.target.name]: e.target.value })); }

  return (
    <div>
      <div className="page-head"><div><h1>{t("diagnostics")}</h1><p>{t("diag.staffSubtitle")}</p></div></div>
      <div className="pipeline">
        {INV_STATUSES.map(function (s) {
          const n = list.filter(function (i) { return i.status === s; }).length;
          return <button key={s} className={"pipe-step" + (status === s ? " on" : "")} onClick={function () { setStatus(status === s ? "" : s); }}><strong>{status && status !== s ? "–" : n}</strong><span>{tv("st", s)}</span></button>;
        })}
      </div>
      {error && !editing && <p className="error-text" role="alert">{errorText}</p>}
      {message && <p className="success-text">{t(message)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("refs.id")}</th><th>{t("patientName")}</th><th>{t("rd.investigationType")}</th><th>{t("rd.referral")}</th><th>{t("diag.sampleDateCol")}</th><th>{t("diag.report")}</th>{isClinician && <th>{t("diag.doctorReview")}</th>}<th>{t("diag.nextAction")}</th><th>{t("status")}</th><th></th></tr></thead>
          <tbody>
            {list.map(function (i) {
              return (
                <tr key={i.id}>
                  <td>#{i.id}</td><td><Link to={"/patients/" + i.patient_id}>{i.full_name}</Link><br /><small className="muted">{i.patient_code}</small></td>
                  <td>{tv("inv", i.investigation_type)}</td><td>{i.referral_id ? <Link to={"/referrals/" + i.referral_id}>#{i.referral_id}</Link> : "-"}</td>
                  <td>{formatDate(i.sample_collection_date)}</td>
                  <td>{i.report_file ? <button type="button" className="link-btn" onClick={function () { openSecureFile("report:" + i.id).catch(setError); }}>{t("diag.viewReport")}</button> : "-"}{i.report_summary && <><br /><small>{i.report_summary}</small></>}</td>
                  {isClinician && <td>{i.doctor_review || "-"}</td>}<td>{i.next_action || "-"}</td><td><StatusBadge value={i.status} /></td>
                  <td className="row-actions">
                    {canUpdate && <button className="btn btn-ghost btn-sm" onClick={function () { openEdit(i); }}>{t("update")}</button>}
                    {i.referral_id && <Link className="btn btn-ghost btn-sm" to={"/referrals/" + i.referral_id + "#outcomes"}>{t("wf.diag.outcomesLink")}</Link>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.length === 0 && <div className="empty">{t("diag.emptyStaff")}</div>}
      </div>

      {editing && (
        <Modal title={t("diag.updateTitle", { id: editing.id, name: editing.full_name })} wide onClose={function () { setEditing(null); }}>
          <form className="form-grid" onSubmit={save}>
            <p className="muted span-2 diag-help">{isClinician ? t("wf.diag.forwardOnly") : t("wf.diag.navigatorHelp")}</p>
            <label>{t("status")}<select name="status" value={form.status} onChange={change}>{statusOptions(editing).map(function (s) { return <option key={s} value={s}>{tv("st", s)}</option>; })}</select></label>
            <label>{t("diag.sampleDateCol")}<input type="date" name="sample_collection_date" value={form.sample_collection_date} onChange={change} /></label>
            <label className="span-2">{t("diag.uploadReport")}<input type="file" accept="application/pdf,image/jpeg,image/png" onChange={function (e) { setFile(e.target.files[0]); }} /></label>
            <label className="span-2">{t("diag.summary")}<textarea name="report_summary" rows="2" value={form.report_summary} onChange={change} /></label>
            {isClinician && <label className="span-2">{t("diag.doctorReview")}<textarea name="doctor_review" rows="2" value={form.doctor_review} onChange={change} /></label>}
            <label className="span-2">{t("diag.nextAction")}<input name="next_action" value={form.next_action} onChange={change} /></label>
            {editing.referral_id && <p className="muted span-2 diag-help">{t("wf.diag.outcomesHelp")} <Link to={"/referrals/" + editing.referral_id + "#outcomes"}>{t("wf.diag.outcomesLink")}</Link></p>}
            {error && <p className="error-text span-2" role="alert">{errorText}</p>}
            <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={function () { setEditing(null); }}>{t("cancel")}</button><button className="btn btn-primary">{t("save")}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export default DiagnosticsPage;
