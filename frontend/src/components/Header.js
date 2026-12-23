import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import { useTheme } from "../services/ThemeContext";
import LanguageSwitcher from "./LanguageSwitcher";
import Icon from "./Icon";
import { collectStaffAlerts } from "../services/staffAlerts";
import "./Header.css";

function Header(props) {
  const { user, logout } = useAuth();
  const { t } = useLang();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [notes, setNotes] = useState([]);
  const [showNotes, setShowNotes] = useState(false);

  useEffect(function () {
    let alive = true;
    collectStaffAlerts(api, user).then(function (list) { if (alive) setNotes(list); }).catch(function () {});
    return function () { alive = false; };
  }, [user.role, user.id]);

  const initials = user.name.split(" ").map(function (w) { return w[0]; }).join("").slice(0, 2).toUpperCase();

  async function doLogout() {
    const result = await logout();
    navigate(result.loginPage, { replace: true, state: { logoutFailed: result.revokeFailed } });
  }

  return (
    <header className="header">
      <button className="header-menu" onClick={props.onMenu} aria-label={t("openMenu")} aria-expanded={props.menuOpen}>
        <Icon name={props.menuOpen ? "x" : "menu"} size={22} />
      </button>
      <button className="header-collapse" onClick={props.onCollapse} aria-label={t("nav.collapse")}>
        <Icon name={props.collapsed ? "chevronRight" : "chevronLeft"} size={18} />
      </button>
      <div className="header-place">
        <strong>{t("brand.district")}</strong>
        <small>{t("brand.state")}</small>
      </div>
      <div className="header-spacer"></div>
      <LanguageSwitcher />
      <button type="button" className="header-icon-btn" onClick={toggleTheme} aria-label={t("theme.toggle")}>
        <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
      </button>
      <div className="header-bell-wrap">
        <button className="header-icon-btn" onClick={function () { setShowNotes(!showNotes); }} aria-label={t("notifications")} aria-expanded={showNotes}>
          <Icon name="bell" size={18} />{notes.length > 0 && <span className="bell-dot">{notes.length}</span>}
        </button>
        {showNotes && (
          <div className="bell-panel">
            <strong>{t("notifications")}</strong>
            {notes.length === 0 && <p className="muted">{t("hdr.noNotifications")}</p>}
            {notes.map(function (n, i) {
              return <Link key={i} to={n.to} onClick={function () { setShowNotes(false); }}>{t(n.key, { n: n.n })}</Link>;
            })}
            <Link className="bell-all" to="/alerts" onClick={function () { setShowNotes(false); }}>{t("nav.viewAll")}</Link>
          </div>
        )}
      </div>
      <div className="header-user">
        <div className="avatar" aria-hidden="true">{initials}</div>
        <div className="header-user-text">
          <strong>{user.name}</strong>
          <span className="header-role">{t(user.role)}</span>
        </div>
      </div>
      <button className="header-logout" onClick={doLogout}><Icon name="logout" size={16} /><span>{t("logout")}</span></button>
    </header>
  );
}
export default Header;
