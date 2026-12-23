import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../services/AuthContext";
import { useLang } from "../../translations/LanguageContext";
import LanguageSwitcher from "../../components/LanguageSwitcher";
import Icon from "../../components/Icon";
import OfflineBanner from "../../components/OfflineBanner";
import PwaManager from "../../components/PwaManager";
import { useTheme } from "../../services/ThemeContext";
import logo from "../../assets/logo.svg";
import "./PatientPortal.css";

const NAV = [
  { to: "/patient", key: "pnav.home", icon: "home", end: true },
  { to: "/patient/profile", key: "pnav.profile", icon: "user" },
  { to: "/patient/appointments", key: "pnav.appointments", icon: "calendar" },
  { to: "/patient/book", key: "pnav.book", icon: "calendarPlus" },
  { to: "/patient/screenings", key: "pnav.screenings", icon: "clipboard" },
  { to: "/patient/reports", key: "pnav.reports", icon: "fileText" },
  { to: "/patient/referrals", key: "pnav.referrals", icon: "referral" },
  { to: "/patient/diagnostics", key: "pnav.diagnostics", icon: "flask" },
  { to: "/patient/follow-ups", key: "pnav.followUps", icon: "clock" },
  { to: "/patient/notifications", key: "pnav.notifications", icon: "bell" },
  { to: "/patient/help", key: "pnav.help", icon: "help" },
];

// Patient portal frame: header (language, notifications, logout), side navigation, footer.
function PatientLayout() {
  const { user, logout } = useAuth();
  const { t } = useLang();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteCount, setNoteCount] = useState(0);

  useEffect(function () { setMenuOpen(false); }, [location.pathname]);
  useEffect(function () {
    api.get("/patient-portal/notifications").then(function (r) { setNoteCount(r.data.length); }).catch(function () {});
  }, []);

  async function doLogout() {
    const result = await logout();
    navigate(result.loginPage, { replace: true, state: { logoutFailed: result.revokeFailed } });
  }
  function saveLanguage(code) { api.put("/patient-portal/me/language", { language: code }).catch(function () {}); }

  return (
    <div className="pp">
      <a className="sr-only" href="#pp-main">{t("skipToContent")}</a>
      <header className="pp-header">
        <button className="pp-menu-btn" onClick={function () { setMenuOpen(!menuOpen); }} aria-label={t("openMenu")} aria-expanded={menuOpen}>
          <Icon name={menuOpen ? "x" : "menu"} size={22} />
        </button>
        <Link to="/patient" className="pp-brand">
          <img src={logo} alt="" width="36" height="36" />
          <span><strong>{t("appName")}</strong><small>{t("pp.portalName")}</small></span>
        </Link>
        <div className="pp-header-spacer"></div>
        <LanguageSwitcher light onChange={saveLanguage} />
        <button type="button" className="pp-icon-btn" onClick={toggleTheme} aria-label={t("theme.toggle")}>
          <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
        </button>
        <Link to="/patient/notifications" className="pp-icon-btn" aria-label={t("pnav.notifications")}>
          <Icon name="bell" size={20} />
          {noteCount > 0 && <span className="pp-dot">{noteCount > 9 ? "9+" : noteCount}</span>}
        </Link>
        <div className="pp-user">
          <span className="pp-avatar"><Icon name="user" size={18} /></span>
          <span className="pp-user-text"><strong>{user.name}</strong><small>{user.patient_code}</small></span>
        </div>
        <button className="btn btn-ghost btn-sm pp-logout-top" onClick={doLogout}><Icon name="logout" size={16} />{t("logout")}</button>
      </header>

      <nav className={"pp-nav" + (menuOpen ? " open" : "")} aria-label={t("pp.mainNav")}>
        {NAV.map(function (n) {
          return (
            <NavLink key={n.to} to={n.to} end={n.end} className={function (x) { return "pp-nav-link" + (x.isActive ? " active" : ""); }}>
              <Icon name={n.icon} size={16} />{t(n.key)}
            </NavLink>
          );
        })}
      </nav>
      <div className="pp-body">
        <main id="pp-main" className="pp-main"><OfflineBanner /><PwaManager /><Outlet /></main>
      </div>

      <footer className="pp-footer">
        <span>© {new Date().getFullYear()} {t("appName")} · {t("pp.footerPrivacy")}</span>
        <Link to="/patient/help">{t("pnav.help")}</Link>
      </footer>
    </div>
  );
}
export default PatientLayout;
