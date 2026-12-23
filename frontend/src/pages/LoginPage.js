import { useState } from "react";
import { useNavigate, Navigate, useSearchParams, useLocation } from "react-router-dom";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import api, { errorMessage } from "../services/api";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import "./LoginPage.css";

function errorCode(err) {
  return err && err.response && err.response.data ? err.response.data.code : null;
}

// Healthcare staff login (Health Worker, Medical Officer, Specialist, Patient Navigator, District Admin).
// Accounts with MFA enabled get a second step asking for the 6-digit authenticator code.
function LoginPage() {
  const { user, login, verifyMfa } = useAuth();
  const { t } = useLang();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [mode, setMode] = useState(params.get("register") ? "register" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phc, setPhc] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [mfaToken, setMfaToken] = useState(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(null);
  const [recoveryMode, setRecoveryMode] = useState(false);

  if (user) return <Navigate to={user.role === "PATIENT" ? "/patient" : "/"} replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    const errs = {};
    if (!email.trim()) errs.email = "auth.emailRequired";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errs.email = "auth.emailInvalid";
    if (!password) errs.password = "auth.passwordRequired";
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      const result = await login(email.trim(), password);
      if (result && result.mfaRequired) {
        setMfaToken(result.mfaToken);
        setCode(""); setCodeError(null);
        setBusy(false);
        return;
      }
      navigate("/", { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  async function handleVerify(e) {
    e.preventDefault();
    if (recoveryMode ? !/^[A-Fa-f0-9-]{18,24}$/.test(code) : !/^[0-9]{6}$/.test(code)) { setCodeError("ins.secCodeInvalid"); return; }
    setCodeError(null); setBusy(true); setError(null);
    try {
      await verifyMfa(mfaToken, code, recoveryMode);
      navigate("/", { replace: true });
    } catch (err) {
      setBusy(false);
      setCode("");
      // An expired or used sign-in token cannot be retried: start again from the password step
      if (errorCode(err) === "MFA_EXPIRED") { backToPassword(); setError(err); return; }
      setError(err);
    }
  }

  function backToPassword() {
    setMfaToken(null); setCode(""); setCodeError(null); setPassword(""); setError(null); setRecoveryMode(false);
  }

  function showLogin() {
    setMode("login"); setError(null); setFieldErrors({}); setPassword(""); setConfirmPassword("");
  }

  async function handleRegister(e) {
    e.preventDefault();
    const errs = {};
    if (!fullName.trim()) errs.fullName = "auth.nameRequired";
    if (!email.trim()) errs.email = "auth.emailRequired";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errs.email = "auth.emailInvalid";
    if (!phc.trim()) errs.phc = "auth.phcRequired";
    if (password.length < 8) errs.password = "auth.passwordShort";
    if (password !== confirmPassword) errs.confirmPassword = "auth.passwordMismatch";
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null); setNotice("");
    try {
      await api.post("/auth/register", { full_name: fullName.trim(), email: email.trim(), password: password, phc: phc.trim() });
      setPassword(""); setConfirmPassword(""); setMode("login"); setNotice("auth.registered");
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  }

  const errorAlert = error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(error, t)}</p></div>;

  return (
    <AuthShell introTitle={t("auth.staffIntroTitle")} introText={t("auth.staffIntroText")}
      points={[{ icon: "camera", text: t("auth.point1") }, { icon: "clipboardCheck", text: t("auth.point2") }, { icon: "referral", text: t("auth.point3") }]}>
      {mfaToken ? (
        <form className="auth-form" onSubmit={handleVerify} noValidate>
          <h2>{t("ins.mfaTitle")}</h2>
          <p className="auth-sub">{t("ins.mfaSubtitle")}</p>
          {location.state && location.state.logoutFailed && <div className="alert alert-warn" role="alert">{t("auth.logoutIncomplete")}</div>}

          <label htmlFor="staff-mfa-code">{t(recoveryMode ? "ins.mfaRecoveryCode" : "ins.mfaCode")}
            <input id="staff-mfa-code" className={"mfa-code-input" + (codeError ? " input-invalid" : "")} type="text" inputMode={recoveryMode ? "text" : "numeric"} pattern={recoveryMode ? undefined : "[0-9]*"}
              autoComplete="one-time-code" maxLength={recoveryMode ? 24 : 6} value={code} autoFocus aria-invalid={!!codeError} aria-describedby="staff-mfa-hint"
              onChange={function (e) { setCode(recoveryMode ? e.target.value.toUpperCase().replace(/[^A-F0-9-]/g, "").slice(0, 24) : e.target.value.replace(/\D/g, "").slice(0, 6)); }} />
            {codeError && <span className="auth-field-error">{t(codeError)}</span>}
          </label>
          <p id="staff-mfa-hint" className="auth-note"><Icon name="clock" size={16} />{t("ins.mfaHint")}</p>

          {errorAlert}

          <button className="btn btn-primary" disabled={busy}>
            {busy ? <><span className="spinner"></span>{t("ins.mfaVerifying")}</> : <><Icon name="shield" size={18} />{t("ins.mfaVerify")}</>}
          </button>
          <button type="button" className="mfa-back" onClick={function () { setRecoveryMode(!recoveryMode); setCode(""); setCodeError(null); }} disabled={busy}>
            {t(recoveryMode ? "ins.mfaUseAuthenticator" : "ins.mfaUseRecovery")}
          </button>
          <button type="button" className="mfa-back" onClick={backToPassword} disabled={busy}><Icon name="chevronLeft" size={16} />{t("ins.mfaBack")}</button>
        </form>
      ) : mode === "register" ? (
        <form className="auth-form" onSubmit={handleRegister} noValidate>
          <h2>{t("auth.registerTitle")}</h2>
          <p className="auth-sub">{t("auth.registerSubtitle")}</p>
          <label htmlFor="reg-name">{t("auth.fullName")}
            <input id="reg-name" value={fullName} autoComplete="name" className={fieldErrors.fullName ? "input-invalid" : ""} aria-invalid={!!fieldErrors.fullName}
              onChange={function (e) { setFullName(e.target.value); }} />
            {fieldErrors.fullName && <span className="auth-field-error">{t(fieldErrors.fullName)}</span>}
          </label>
          <label htmlFor="reg-email">{t("email")}
            <input id="reg-email" type="email" value={email} autoComplete="username" placeholder={t("auth.emailPlaceholder")}
              className={fieldErrors.email ? "input-invalid" : ""} aria-invalid={!!fieldErrors.email}
              onChange={function (e) { setEmail(e.target.value); }} />
            {fieldErrors.email && <span className="auth-field-error">{t(fieldErrors.email)}</span>}
          </label>
          <label htmlFor="reg-phc">{t("auth.phc")}
            <input id="reg-phc" value={phc} className={fieldErrors.phc ? "input-invalid" : ""} aria-invalid={!!fieldErrors.phc}
              onChange={function (e) { setPhc(e.target.value); }} />
            {fieldErrors.phc && <span className="auth-field-error">{t(fieldErrors.phc)}</span>}
          </label>
          <label htmlFor="reg-password">{t("password")}
            <input id="reg-password" type={showPassword ? "text" : "password"} value={password} autoComplete="new-password"
              className={fieldErrors.password ? "input-invalid" : ""} aria-invalid={!!fieldErrors.password}
              onChange={function (e) { setPassword(e.target.value); }} />
            {fieldErrors.password && <span className="auth-field-error">{t(fieldErrors.password)}</span>}
          </label>
          <label htmlFor="reg-confirm">{t("auth.confirmPassword")}
            <input id="reg-confirm" type={showPassword ? "text" : "password"} value={confirmPassword} autoComplete="new-password"
              className={fieldErrors.confirmPassword ? "input-invalid" : ""} aria-invalid={!!fieldErrors.confirmPassword}
              onChange={function (e) { setConfirmPassword(e.target.value); }} />
            {fieldErrors.confirmPassword && <span className="auth-field-error">{t(fieldErrors.confirmPassword)}</span>}
          </label>
          {errorAlert}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <><span className="spinner"></span>{t("auth.registering")}</> : <><Icon name="user" size={18} />{t("auth.register")}</>}
          </button>
          <button type="button" className="auth-switch" onClick={showLogin}>{t("auth.haveAccount")}</button>
        </form>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <h2>{t("auth.staffTitle")}</h2>
          <p className="auth-sub">{t("auth.staffSubtitle")}</p>
          {location.state && location.state.logoutFailed && <div className="alert alert-warn" role="alert">{t("auth.logoutIncomplete")}</div>}
          {params.get("expired") && !error && <div className="alert alert-info" role="status"><Icon name="info" size={18} /><p>{t("auth.sessionExpired")}</p></div>}

          <label htmlFor="staff-email">{t("email")}
            <input id="staff-email" type="email" value={email} autoComplete="username" placeholder={t("auth.emailPlaceholder")}
              className={fieldErrors.email ? "input-invalid" : ""} aria-invalid={!!fieldErrors.email}
              onChange={function (e) { setEmail(e.target.value); }} />
            {fieldErrors.email && <span className="auth-field-error">{t(fieldErrors.email)}</span>}
          </label>

          <label htmlFor="staff-password">{t("password")}
            <div className={"input-group" + (fieldErrors.password ? " input-invalid" : "")}>
              <input id="staff-password" type={showPassword ? "text" : "password"} value={password} autoComplete="current-password"
                aria-invalid={!!fieldErrors.password} onChange={function (e) { setPassword(e.target.value); }} />
              <button type="button" className="input-addon-btn" onClick={function () { setShowPassword(!showPassword); }}
                aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}>
                <Icon name={showPassword ? "eyeOff" : "eye"} size={18} />
              </button>
            </div>
            {fieldErrors.password && <span className="auth-field-error">{t(fieldErrors.password)}</span>}
          </label>

          {notice && <p className="success-text" role="status">{t(notice)}</p>}
          {errorAlert}

          <button className="btn btn-primary" disabled={busy}>
            {busy ? <><span className="spinner"></span>{t("auth.signingIn")}</> : <><Icon name="lock" size={18} />{t("signIn")}</>}
          </button>
          <button type="button" className="btn btn-outline" onClick={function () { setMode("register"); setError(null); setNotice(""); setFieldErrors({}); }}>
            {t("auth.register")}
          </button>
          <p className="auth-note"><Icon name="info" size={16} />{t("auth.forgotPassword")}</p>
        </form>
      )}
    </AuthShell>
  );
}
export default LoginPage;
