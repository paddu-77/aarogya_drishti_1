import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import Icon from "../components/Icon";
import { ROLES, formatDate } from "../services/labels";
import "./UsersPage.css";

const EMPTY = { full_name: "", email: "", password: "", role: "HEALTH_WORKER", phc: "" };

// District Administrator: user and role management
function UsersPage() {
  const { user: me } = useAuth();
  const { t } = useLang();
  const [users, setUsers] = useState([]);
  const [role, setRole] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  function load() {
    api.get("/users", { params: { role: role || undefined } }).then(function (r) { setUsers(r.data); }).catch(function (e) { setError(e); });
  }
  useEffect(load, [role]);

  function change(e) { setForm(Object.assign({}, form, { [e.target.name]: e.target.value })); }
  function showError(e) { return typeof e === "string" ? t(e) : errorMessage(e, t); }

  async function save(e) {
    e.preventDefault();
    if (!form.full_name || !form.email || !form.password) { setFormError("required"); return; }
    if (form.password.length < 8) { setFormError("users.passwordMin"); return; }
    try { await api.post("/users", form); setCreating(false); setMessage({ key: "users.created" }); load(); } catch (err) { setFormError(err); }
  }

  async function toggle(u) {
    setError(null); setMessage(null);
    try { await api.patch("/users/" + u.id + "/active", { is_active: !u.is_active }); load(); } catch (err) { setError(err); }
  }

  async function changeRole(u, newRole) {
    if (newRole === u.role) return;
    if (!window.confirm(t("users.roleConfirm", { name: u.full_name, role: t(newRole) }))) { load(); return; }
    setError(null); setMessage(null);
    try { await api.patch("/users/" + u.id + "/role", { role: newRole }); setMessage({ key: "users.roleChanged", vars: { name: u.full_name } }); load(); }
    catch (err) { setError(err); load(); }
  }

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("users")}</h1><p>{t("users.count", { n: users.length })}</p></div>
        <button className="btn btn-primary" onClick={function () { setForm(EMPTY); setFormError(null); setCreating(true); }}><Icon name="plus" size={16} />{t("users.add")}</button>
      </div>
      <div className="toolbar">
        <select value={role} onChange={function (e) { setRole(e.target.value); }} aria-label={t("users.role")}>
          <option value="">{t("users.role")}: {t("all")}</option>
          {ROLES.map(function (r) { return <option key={r} value={r}>{t(r)}</option>; })}
        </select>
      </div>
      <p className="muted">{t("users.roleHelp")}</p>
      {error && <p className="error-text" role="alert">{showError(error)}</p>}
      {message && <p className="success-text">{t(message.key, message.vars)}</p>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t("users.name")}</th><th>{t("email")}</th><th>{t("users.role")}</th><th>{t("phc")}</th><th>{t("users.createdOn")}</th><th>{t("status")}</th><th>{t("actions")}</th></tr></thead>
          <tbody>
            {users.map(function (u) {
              const self = u.id === me.id;
              return (
                <tr key={u.id}>
                  <td><strong>{u.full_name}</strong>{self && <span className="muted"> ({t("users.you")})</span>}</td><td>{u.email}</td>
                  <td>
                    {self ? t(u.role) : (
                      <select value={u.role} aria-label={t("users.changeRoleFor", { name: u.full_name })} onChange={function (e) { changeRole(u, e.target.value); }}>
                        {ROLES.map(function (r) { return <option key={r} value={r}>{t(r)}</option>; })}
                      </select>
                    )}
                  </td>
                  <td>{u.phc || "-"}</td><td>{formatDate(u.created_at)}</td>
                  <td><StatusBadge value={u.is_active ? "ACTIVE" : "INACTIVE"} /></td>
                  <td>{!self && <button className={"btn btn-sm " + (u.is_active ? "btn-danger" : "btn-outline")} onClick={function () { toggle(u); }}>{u.is_active ? t("deactivate") : t("activate")}</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {creating && (
        <Modal title={t("users.new")} onClose={function () { setCreating(false); }}>
          <form className="form-grid" onSubmit={save}>
            <label className="span-2">{t("users.fullName")} *<input name="full_name" value={form.full_name} onChange={change} /></label>
            <label>{t("email")} *<input type="email" name="email" value={form.email} onChange={change} /></label>
            <label>{t("password")} * ({t("users.min8")})<input type="password" name="password" value={form.password} onChange={change} autoComplete="new-password" /></label>
            <label>{t("users.role")} *<select name="role" value={form.role} onChange={change}>{ROLES.map(function (r) { return <option key={r} value={r}>{t(r)}</option>; })}</select></label>
            <label>{t("phc")}<input name="phc" value={form.phc} onChange={change} /></label>
            {formError && <p className="error-text span-2" role="alert">{showError(formError)}</p>}
            <div className="form-actions span-2"><button type="button" className="btn btn-ghost" onClick={function () { setCreating(false); }}>{t("cancel")}</button><button className="btn btn-primary">{t("save")}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export default UsersPage;
