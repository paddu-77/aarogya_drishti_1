import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../../services/api";
import { useAuth } from "../../services/AuthContext";
import { useLang } from "../../translations/LanguageContext";
import AuthShell from "../../components/AuthShell";
import Icon from "../../components/Icon";
import "./PatientLoginPage.css";

const MOBILE_RE = /^[6-9][0-9]{9}$/;

function formatCountdown(seconds) {
  const s = Math.max(0, seconds);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

// Patient login: mobile number + OTP. Separate from staff login and from the Patient Navigator role.
function PatientLoginPage() {
  const { user, startPatientSession } = useAuth();
  const { t, language } = useLang();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const otpInput = useRef(null);
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState(null);
  const [step, setStep] = useState("mobile");
  const [mobile, setMobile] = useState("");
  const [consent, setConsent] = useState(false);
  const [otp, setOtp] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [profiles, setProfiles] = useState([]);
  const [selectionToken, setSelectionToken] = useState("");
  const [selected, setSelected] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(function () {
    api.get("/patient-auth/config")
      .then(function (r) { setConfig(r.data); })
      .catch(function (e) { setConfigError(e); });
  }, []);

  // One ticker drives both the resend countdown and the OTP expiry display
  useEffect(function () {
    if (step !== "otp") return undefined;
    const id = setInterval(function () { setNow(Date.now()); }, 1000);
    return function () { clearInterval(id); };
  }, [step]);

  useEffect(function () { if (step === "otp" && otpInput.current) otpInput.current.focus(); }, [step]);

  if (user) return <Navigate to={user.role === "PATIENT" ? "/patient" : "/"} replace />;

  const resendIn = Math.ceil((resendAt - now) / 1000);
  const expiresIn = Math.ceil((expiresAt - now) / 1000);
  const available = config && config.available;

  async function requestOtp(e) {
    if (e) e.preventDefault();
    setError(null);
    if (!MOBILE_RE.test(mobile)) { setFieldError("plogin.mobileInvalid"); return; }
    if (!consent) { setFieldError("plogin.consentRequired"); return; }
    setFieldError("");
    setBusy(true);
    try {
      const r = await api.post("/patient-auth/send-otp", { mobile: mobile });
      const start = Date.now();
      setNow(start);
      setResendAt(start + r.data.resend_after * 1000);
      setExpiresAt(start + r.data.expires_in * 1000);
      setDevOtp(r.data.dev_mode ? r.data.dev_otp : "");
      setOtp("");
      setStep("otp");
    } catch (err) {
      const data = err.response && err.response.data;
      if (data && data.code === "OTP_COOLDOWN" && step === "otp") setResendAt(Date.now() + data.retry_after * 1000);
      setError(err);
    }
    setBusy(false);
  }

  function finish(data) {
    startPatientSession(data);
    // Remember the language the patient chose on the login page
    api.put("/patient-portal/me/language", { language: language }).catch(function () {});
    navigate("/patient", { replace: true });
  }

  async function verifyOtp(e) {
    e.preventDefault();
    setError(null);
    if (!/^[0-9]{6}$/.test(otp)) { setFieldError("plogin.otpInvalid"); return; }
    setFieldError("");
    setBusy(true);
    try {
      const r = await api.post("/patient-auth/verify-otp", { mobile: mobile, otp: otp });
      if (r.data.requires_profile_selection) {
        setProfiles(r.data.profiles);
        setSelectionToken(r.data.selection_token);
        setSelected("");
        setStep("profiles");
        setBusy(false);
        return;
      }
      finish(r.data);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  async function chooseProfile(e) {
    e.preventDefault();
    if (!selected) { setFieldError("plogin.chooseProfileRequired"); return; }
    setFieldError(""); setError(null); setBusy(true);
    try {
      const r = await api.post("/patient-auth/select-profile", { selection_token: selectionToken, patient_id: Number(selected) });
      finish(r.data);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  function changeNumber() {
    setStep("mobile"); setOtp(""); setDevOtp(""); setError(null); setFieldError("");
  }

  const errorBox = error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(error, t)}</p></div>;

  return (
    <AuthShell introTitle={t("plogin.introTitle")} introText={t("plogin.introText")}
      points={[{ icon: "calendar", text: t("plogin.point1") }, { icon: "fileText", text: t("plogin.point2") }, { icon: "bell", text: t("plogin.point3") }]}>
      <div className="plogin">
        <div className="plogin-head">
          <h2>{t("plogin.title")}</h2>
          <p>{t("plogin.subtitle")}</p>
        </div>
        {location.state && location.state.logoutFailed && <div className="alert alert-warn" role="alert">{t("auth.logoutIncomplete")}</div>}
        {params.get("expired") && step === "mobile" && !error && <div className="alert alert-info" role="status"><Icon name="info" size={18} /><p>{t("auth.sessionExpired")}</p></div>}
        {configError && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(configError, t)}</p></div>}
        {config && !available && (
          <div className="alert alert-warn" role="alert"><Icon name="alert" size={18} /><p>{t("plogin.unavailable")}</p></div>
        )}

        {step === "mobile" && (
          <form className="auth-form" onSubmit={requestOtp} noValidate>
            <label htmlFor="patient-mobile">{t("mobile")}
              <div className={"input-group" + (fieldError && !MOBILE_RE.test(mobile) ? " input-invalid" : "")}>
                <span className="input-addon">+91</span>
                <input id="patient-mobile" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={mobile}
                  placeholder={t("plogin.mobilePlaceholder")} aria-describedby="mobile-help"
                  onChange={function (e) { setMobile(e.target.value.replace(/\D/g, "").slice(0, 10)); }} />
              </div>
              <span id="mobile-help" className="plogin-help">{t("plogin.mobileHelp")}</span>
            </label>
            <label className="check-row plogin-consent">
              <input type="checkbox" checked={consent} onChange={function (e) { setConsent(e.target.checked); }} />
              <span>{t("plogin.consent")}</span>
            </label>
            {fieldError && <span className="auth-field-error" role="alert">{t(fieldError)}</span>}
            {errorBox}
            <button className="btn btn-primary" disabled={busy || !available}>
              {busy ? <><span className="spinner"></span>{t("plogin.sending")}</> : <><Icon name="smartphone" size={18} />{t("plogin.sendOtp")}</>}
            </button>
            {config && config.dev_mode && <p className="auth-note plogin-devnote"><Icon name="alert" size={16} />{t("plogin.devModeNote")}</p>}
          </form>
        )}

        {step === "otp" && (
          <form className="auth-form" onSubmit={verifyOtp} noValidate>
            <div className="plogin-sent">
              <Icon name="checkCircle" size={18} />
              <span>{t("plogin.otpSentTo", { mobile: "+91 " + mobile })}</span>
              <button type="button" className="link-btn" onClick={changeNumber}>{t("plogin.changeNumber")}</button>
            </div>
            {devOtp && (
              <div className="alert alert-warn plogin-dev" role="status">
                <Icon name="alert" size={18} />
                <div>
                  <strong>{t("plogin.devTitle")}</strong>
                  <p>{t("plogin.devText")}</p>
                  <p className="plogin-dev-code">{t("plogin.devOtp")}: <code>{devOtp}</code></p>
                </div>
              </div>
            )}
            <label htmlFor="patient-otp">{t("plogin.enterOtp")}
              <input id="patient-otp" ref={otpInput} className={"plogin-otp" + (fieldError ? " input-invalid" : "")} type="text" inputMode="numeric"
                autoComplete="one-time-code" maxLength={6} value={otp} placeholder="••••••" aria-describedby="otp-expiry"
                onChange={function (e) { setOtp(e.target.value.replace(/\D/g, "").slice(0, 6)); }} />
              <span id="otp-expiry" className={"plogin-help" + (expiresIn <= 0 ? " plogin-expired" : "")}>
                {expiresIn > 0 ? t("plogin.otpValidFor", { time: formatCountdown(expiresIn) }) : t("plogin.otpExpired")}
              </span>
            </label>
            {fieldError && <span className="auth-field-error" role="alert">{t(fieldError)}</span>}
            {errorBox}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <><span className="spinner"></span>{t("plogin.verifying")}</> : <><Icon name="shield" size={18} />{t("plogin.verifyOtp")}</>}
            </button>
            <div className="plogin-resend">
              <span>{t("plogin.noOtp")}</span>
              {resendIn > 0
                ? <span className="muted">{t("plogin.resendIn", { s: resendIn })}</span>
                : <button type="button" className="link-btn" onClick={requestOtp} disabled={busy}>{t("plogin.resendOtp")}</button>}
            </div>
          </form>
        )}

        {step === "profiles" && (
          <form className="auth-form" onSubmit={chooseProfile} noValidate>
            <div>
              <h3 className="plogin-step-title">{t("plogin.chooseProfile")}</h3>
              <p className="plogin-help">{t("plogin.chooseProfileHelp")}</p>
            </div>
            <div className="plogin-profiles" role="radiogroup" aria-label={t("plogin.chooseProfile")}>
              {profiles.map(function (p) {
                return (
                  <label key={p.id} className={"plogin-profile" + (String(p.id) === selected ? " on" : "")}>
                    <input type="radio" name="profile" value={p.id} checked={String(p.id) === selected} onChange={function () { setSelected(String(p.id)); }} />
                    <span className="plogin-profile-avatar"><Icon name="user" size={18} /></span>
                    <span><strong>{p.full_name}</strong><small>{p.patient_code} · {p.village}</small></span>
                  </label>
                );
              })}
            </div>
            {fieldError && <span className="auth-field-error" role="alert">{t(fieldError)}</span>}
            {errorBox}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? <><span className="spinner"></span>{t("loading")}</> : <>{t("plogin.continue")}<Icon name="chevronRight" size={18} /></>}
            </button>
            <button type="button" className="link-btn" onClick={changeNumber}>{t("plogin.changeNumber")}</button>
          </form>
        )}

        <details className="plogin-privacy">
          <summary><Icon name="lock" size={16} />{t("plogin.privacyTitle")}</summary>
          <ul>
            <li>{t("plogin.privacy1")}</li>
            <li>{t("plogin.privacy2")}</li>
            <li>{t("plogin.privacy3")}</li>
            <li>{t("plogin.privacy4")}</li>
          </ul>
        </details>

        <div className="plogin-help-box">
          <h3><Icon name="help" size={18} />{t("help.title")}</h3>
          <p>{t("plogin.helpText")}</p>
          <div className="plogin-help-links">
            <a href="tel:104"><Icon name="phone" size={16} />{t("help.healthHelpline")} <strong>104</strong></a>
            <a href="tel:108"><Icon name="ambulance" size={16} />{t("help.emergency")} <strong>108</strong></a>
          </div>
        </div>
      </div>
    </AuthShell>
  );
}
export default PatientLoginPage;
