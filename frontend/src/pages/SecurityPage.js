import { useEffect, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import Icon from "../components/Icon";
import "./SecurityPage.css";

function groupsOf4(secret) {
  return String(secret || "").match(/.{1,4}/g) || [];
}

// 6-digit authenticator code input shared by the enable and disable forms
function CodeField(props) {
  const { t } = useLang();
  return (
    <label className="field sec-code-field" htmlFor={props.id}>{t("ins.secCode")}
      <input id={props.id} className={"sec-code" + (props.invalid ? " input-invalid" : "")} type="text" inputMode="numeric" pattern="[0-9]*"
        autoComplete="one-time-code" maxLength={6} value={props.value} aria-invalid={!!props.invalid}
        onChange={function (e) { props.onChange(e.target.value.replace(/\D/g, "").slice(0, 6)); }} />
    </label>
  );
}

// Account security for staff: signed-in identity and time-based authenticator (TOTP) MFA
function SecurityPage() {
  const { updateUser } = useAuth();
  const { t } = useLang();
  const [me, setMe] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [copyState, setCopyState] = useState(null);

  function load() {
    return api.get("/auth/me").then(function (r) { setMe(r.data.user); }).catch(function (e) { setLoadError(e); });
  }
  useEffect(function () { load(); }, []);

  function resetForm() { setCode(""); setError(null); setCopyState(null); }

  async function startSetup() {
    setBusy(true); resetForm(); setMessage(null);
    if (!password) { setError("ins.secPasswordRequired"); setBusy(false); return; }
    try { const r = await api.post("/auth/mfa/setup", { password: password }); setSetup(r.data); }
    catch (err) { setError(err); }
    setBusy(false);
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopyState("ins.secCopied");
    } catch (e) {
      setCopyState("ins.secCopyFailed");
    }
  }

  async function submitCode(e, path, done) {
    e.preventDefault();
    if (!/^[0-9]{6}$/.test(code)) { setError("ins.secCodeInvalid"); return; }
    setBusy(true); setError(null); setMessage(null);
    try {
      if (!password) { setError("ins.secPasswordRequired"); setBusy(false); return; }
      const r = await api.post(path, { code: code, password: password });
      updateUser({ mfa_enabled: r.data.mfa_enabled });
      if (r.data.recovery_codes) setRecoveryCodes(r.data.recovery_codes);
      setSetup(null); resetForm();
      setMessage(done);
      await load();
    } catch (err) { setError(err); }
    setBusy(false);
  }

  async function regenerateCodes(e) {
    e.preventDefault();
    if (!password) { setError("ins.secPasswordRequired"); return; }
    if (!/^[0-9]{6}$/.test(code)) { setError("ins.secCodeInvalid"); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.post("/auth/mfa/recovery-codes", { code: code, password: password });
      setRecoveryCodes(r.data.recovery_codes || []);
      setCode("");
      setMessage("ins.secRecoveryRegenerated");
    } catch (err) { setError(err); }
    setBusy(false);
  }

  const errorText = !error ? null : typeof error === "string" ? t(error) : errorMessage(error, t);
  if (loadError) return <div className="card error-text">{errorMessage(loadError, t)}</div>;
  if (!me) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;

  return (
    <div className="security-page">
      <div className="page-head"><div><h1>{t("security")}</h1><p>{t("ins.secSubtitle")}</p></div></div>

      {message && <div className="alert alert-success" role="status"><Icon name="checkCircle" size={18} /><p>{t(message)}</p></div>}
      {recoveryCodes.length > 0 && (
        <section className="card sec-panel" aria-live="polite">
          <div className="alert alert-warn"><Icon name="alert" size={18} /><p>{t("ins.secRecoveryWarning")}</p></div>
          <h3>{t("ins.secRecoveryTitle")}</h3>
          <div className="sec-recovery-list">{recoveryCodes.map(function (item) { return <code key={item}>{item}</code>; })}</div>
          <button type="button" className="btn btn-outline btn-sm" onClick={function () { navigator.clipboard.writeText(recoveryCodes.join("\n")).then(function () { setMessage("ins.secRecoveryCopied"); }).catch(function () { setError("ins.secCopyFailed"); }); }}>
            <Icon name="clipboard" size={14} />{t("ins.secCopyRecovery")}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={function () { setRecoveryCodes([]); }}>{t("close")}</button>
        </section>
      )}

      <div className="grid-2 sec-top">
        <section className="card">
          <h3>{t("ins.secAccount")}</h3>
          <div className="info-list">
            <div><span>{t("ins.secName")}</span><strong>{me.name}</strong></div>
            <div><span>{t("ins.secRole")}</span><strong>{t(me.role)}</strong></div>
            <div><span>{t("phc")}</span><strong>{me.phc || t("ins.secNoPhc")}</strong></div>
            <div><span>{t("ins.secMfaStatus")}</span><strong className={me.mfa_enabled ? "sec-on" : "sec-off"}>
              <Icon name={me.mfa_enabled ? "shield" : "alert"} size={16} />{me.mfa_enabled ? t("ins.secOn") : t("ins.secOff")}</strong></div>
          </div>
        </section>
        <section className="card">
          <h3>{t("ins.secWhatTitle")}</h3>
          <p>{t("ins.secWhat1")}</p>
          <p className="muted">{t("ins.secWhat2")}</p>
        </section>
      </div>

      {me.mfa_enabled ? (
        <section className="card sec-panel">
          <div className="alert alert-success"><Icon name="shield" size={18} /><p>{t("ins.secOnText")}</p></div>
          <h3>{t("ins.secDisableTitle")}</h3>
          <p className="muted">{t("ins.secDisableText")}</p>
          <label className="field">{t("password")}<input type="password" autoComplete="current-password" value={password} onChange={function (e) { setPassword(e.target.value); }} /></label>
          <form className="sec-code-form" onSubmit={function (e) { submitCode(e, "/auth/mfa/disable", "ins.secDisabled"); }} noValidate>
            <CodeField id="mfa-disable-code" value={code} invalid={error === "ins.secCodeInvalid"} onChange={setCode} />
            <button className="btn btn-outline" disabled={busy}>{busy ? t("ins.secWorking") : t("ins.secDisableTitle")}</button>
          </form>
          <h3>{t("ins.secRecoveryRegenerate")}</h3>
          <form className="sec-code-form" onSubmit={regenerateCodes} noValidate>
            <CodeField id="mfa-recovery-code" value={code} invalid={error === "ins.secCodeInvalid"} onChange={setCode} />
            <button className="btn btn-outline" disabled={busy}>{t("ins.secRecoveryRegenerate")}</button>
          </form>
          {errorText && <p className="error-text" role="alert">{errorText}</p>}
          <p className="muted sec-small"><Icon name="info" size={16} /> {t("ins.secLostPhone")}</p>
        </section>
      ) : (
        <section className="card sec-panel">
          {me.mfa_recommended && <div className="alert alert-warn"><Icon name="alert" size={18} /><p>{t("ins.secRecommended")}</p></div>}
          {!setup && (
            <>
              <label className="field">{t("password")}<input type="password" autoComplete="current-password" value={password} onChange={function (e) { setPassword(e.target.value); }} /></label>
              <button className="btn btn-primary" onClick={startSetup} disabled={busy}><Icon name="shield" size={16} />{busy ? t("ins.secWorking") : t("ins.secStart")}</button>
              {errorText && <p className="error-text" role="alert">{errorText}</p>}
            </>
          )}
          {setup && (
            <>
              <h3>{t("ins.secStepsTitle")}</h3>
              <ol className="sec-steps">
                <li>{t("ins.secStep1")}</li>
                <li>{t("ins.secStep2g")}<br />{t("ins.secStep2m")}</li>
                <li>{t("ins.secStep3")}</li>
                <li>{t("ins.secStep4")}</li>
              </ol>

              <div className="sec-key-box">
                <img className="sec-qr" src={setup.qr_data_url} alt={t("ins.secQrAlt")} />
                <span className="sec-key-label">{t("ins.secKey")}</span>
                <div className="sec-key-row">
                  <code className="sec-key" aria-label={t("ins.secKey")}>
                    {groupsOf4(setup.secret).map(function (g, i) { return <span key={i}>{g}</span>; })}
                  </code>
                  <button type="button" className="btn btn-outline btn-sm" onClick={copySecret}><Icon name="clipboard" size={14} />{t("ins.secCopy")}</button>
                </div>
                {copyState && <p className={copyState === "ins.secCopied" ? "success-text" : "error-text"} role="status">{t(copyState)}</p>}
                <p className="muted sec-small">{t("ins.secKeyHint")}</p>
              </div>

              <details className="sec-link">
                <summary>{t("ins.secLink")}</summary>
                <code className="sec-url">{setup.otpauth_url}</code>
              </details>
              <p className="muted sec-small"><Icon name="lock" size={16} /> {t("ins.secLinkHint")}</p>

              <form className="sec-code-form" onSubmit={function (e) { submitCode(e, "/auth/mfa/enable", "ins.secEnabled"); }} noValidate>
                <label className="field">{t("password")}<input type="password" autoComplete="current-password" value={password} onChange={function (e) { setPassword(e.target.value); }} /></label>
                <CodeField id="mfa-enable-code" value={code} invalid={error === "ins.secCodeInvalid"} onChange={setCode} />
                <button className="btn btn-primary" disabled={busy}>{busy ? t("ins.secWorking") : t("ins.secEnable")}</button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={function () { setSetup(null); resetForm(); }}>{t("cancel")}</button>
              </form>
              {errorText && <p className="error-text" role="alert">{errorText}</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
export default SecurityPage;
