import { NavLink } from "react-router-dom";
import { useLang } from "../translations/LanguageContext";
import LanguageSwitcher from "./LanguageSwitcher";
import { useTheme } from "../services/ThemeContext";
import Icon from "./Icon";
import logo from "../assets/logo.svg";
import "./AuthShell.css";

function AuthShell(props) {
  const { t } = useLang();
  const { theme, toggleTheme } = useTheme();
  return (
    <div className="gate">
      <section className="gate-story" aria-hidden={props.compactIntro ? "true" : undefined}>
        <div className="gate-mark">
          <img src={logo} alt="" width="52" height="52" />
          <div>
            <strong>{t("appName")}</strong>
            <span>{t("brand.portal")}</span>
          </div>
        </div>
        <p className="gate-place">{t("brand.district")}<br />{t("brand.state")}</p>
        <h1>{props.introTitle}</h1>
        <p className="gate-lead">{props.introText}</p>
        <svg className="gate-art" viewBox="0 0 420 220" aria-hidden="true">
          <circle cx="250" cy="110" r="92" fill="#789B83" />
          <circle cx="250" cy="110" r="58" fill="#F6F5EC" />
          <circle cx="250" cy="110" r="24" fill="#244B39" />
          <circle cx="258" cy="102" r="7" fill="#C9A45C" />
          <path d="M40 168c48-62 96-78 150-78" fill="none" stroke="#B9CDBB" strokeWidth="10" strokeLinecap="round" />
          <path d="M70 188c36-28 78-40 130-36" fill="none" stroke="#C9A45C" strokeWidth="6" strokeLinecap="round" />
          <rect x="28" y="36" width="72" height="8" rx="4" fill="#B9CDBB" />
          <rect x="28" y="54" width="46" height="8" rx="4" fill="#C9A45C" />
        </svg>
        <ul className="gate-points">
          {props.points.map(function (p, index) {
            return (
              <li key={p.text}>
                <em>{String(index + 1).padStart(2, "0")}</em>
                <Icon name={p.icon} size={18} />
                <span>{p.text}</span>
              </li>
            );
          })}
        </ul>
        <p className="gate-foot">© {new Date().getFullYear()} {t("appName")}</p>
      </section>

      <section className="gate-panel">
        <div className="gate-tools">
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleTheme} aria-label={t("theme.toggle")}>
            <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
          </button>
          <LanguageSwitcher />
        </div>
        <div className="gate-sheet">
          <nav className="gate-switch" aria-label={t("auth.chooseLogin")}>
            <NavLink to="/login" className={function (x) { return "gate-switch-btn" + (x.isActive ? " on" : ""); }}>
              <Icon name="stethoscope" size={16} />{t("auth.staffTab")}
            </NavLink>
            <NavLink to="/patient/login" className={function (x) { return "gate-switch-btn" + (x.isActive ? " on" : ""); }}>
              <Icon name="user" size={16} />{t("auth.patientTab")}
            </NavLink>
          </nav>
          {props.children}
        </div>
      </section>
    </div>
  );
}
export default AuthShell;
