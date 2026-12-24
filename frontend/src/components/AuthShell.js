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
          <rect x="12" y="10" width="396" height="200" rx="18" fill="#0B2635" opacity=".5" />
          <rect x="22" y="18" width="376" height="184" rx="16" fill="#14506A" stroke="#4B91A3" strokeWidth="1.5" />
          <rect x="32" y="28" width="69" height="164" rx="11" fill="#BDE4EC" />
          <circle cx="53" cy="50" r="11" fill="#F4FBFC" />
          <circle cx="53" cy="48" r="4" fill="#15506A" />
          <path d="M45 58c2-5 14-5 16 0" fill="none" stroke="#15506A" strokeWidth="2" strokeLinecap="round" />
          <rect x="42" y="78" width="48" height="18" rx="7" fill="#0E4A63" />
          <rect x="49" y="84" width="7" height="7" rx="2" fill="#7DD5DE" />
          <rect x="61" y="85" width="20" height="4" rx="2" fill="#E8F7F9" />
          <circle cx="52" cy="111" r="4" fill="#39768A" />
          <rect x="62" y="109" width="23" height="4" rx="2" fill="#5C8C9C" />
          <circle cx="52" cy="130" r="4" fill="#39768A" />
          <rect x="62" y="128" width="19" height="4" rx="2" fill="#5C8C9C" />
          <rect x="114" y="34" width="13" height="13" rx="3" fill="#7DD5DE" />
          <rect x="133" y="36" width="119" height="8" rx="4" fill="#EAF8FA" />
          <rect x="344" y="35" width="41" height="12" rx="6" fill="#F4FBFC" />
          <rect x="351" y="39" width="24" height="4" rx="2" fill="#4D7D8D" />
          <rect x="114" y="58" width="81" height="48" rx="7" fill="#F4FBFC" />
          <rect x="202" y="58" width="82" height="48" rx="7" fill="#F4FBFC" />
          <rect x="291" y="58" width="94" height="48" rx="7" fill="#F4FBFC" />
          <rect x="122" y="66" width="38" height="4" rx="2" fill="#7395A0" />
          <circle cx="145" cy="87" r="13" fill="none" stroke="#B9DDE5" strokeWidth="7" />
          <path d="M145 74a13 13 0 0 1 12 18" fill="none" stroke="#1A8CA1" strokeWidth="7" strokeLinecap="round" />
          <rect x="211" y="66" width="48" height="4" rx="2" fill="#7395A0" />
          <circle cx="243" cy="87" r="12" fill="#E4F3F6" />
          <text x="243" y="91" textAnchor="middle" fontSize="10" fontWeight="700" fill="#12647B">45</text>
          <rect x="305" y="66" width="41" height="5" rx="2.5" fill="#7395A0" />
          <text x="305" y="91" fontSize="14" fontWeight="700" fill="#147E9A">42</text>
          <rect x="328" y="87" width="48" height="6" rx="3" fill="#B9DDE5" />
          <rect x="328" y="87" width="32" height="6" rx="3" fill="#27A9B7" />
          <rect x="114" y="115" width="133" height="44" rx="7" fill="#F4FBFC" />
          <rect x="254" y="115" width="131" height="44" rx="7" fill="#F4FBFC" />
          <path d="M124 146l15-12 14 7 16-15 14 8 17-12 16 6 17-15" fill="none" stroke="#2198AD" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="233" cy="123" r="2.5" fill="#2198AD" />
          <circle cx="276" cy="137" r="12" fill="none" stroke="#B9DDE5" strokeWidth="6" />
          <path d="M276 125a12 12 0 0 1 10 18" fill="none" stroke="#27A9B7" strokeWidth="6" strokeLinecap="round" />
          <rect x="296" y="126" width="74" height="5" rx="2.5" fill="#84A6B0" />
          <rect x="296" y="137" width="57" height="5" rx="2.5" fill="#27A9B7" />
          <rect x="296" y="148" width="66" height="5" rx="2.5" fill="#E8B85E" />
          <rect x="114" y="168" width="271" height="17" rx="5" fill="#BDE4EC" />
          <rect x="123" y="174" width="60" height="5" rx="2.5" fill="#5B8998" />
          <rect x="192" y="172" width="42" height="8" rx="3" fill="#1D8EA1" />
          <rect x="239" y="172" width="51" height="8" rx="3" fill="#78C7D0" />
          <rect x="295" y="172" width="35" height="8" rx="3" fill="#E7B552" />
          <rect x="335" y="172" width="42" height="8" rx="3" fill="#5AB99F" />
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
