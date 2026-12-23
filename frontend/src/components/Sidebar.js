import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import Icon from "./Icon";
import logo from "../assets/logo.svg";
import "./Sidebar.css";

const MENU = [
  { section: "overview", to: "/", key: "nav.overview", icon: "grid", roles: "ALL", end: true },
  { section: "care", to: "/patients", key: "nav.patientMgmt", icon: "users", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "care", to: "/patients?register=1", key: "nav.registerPatient", icon: "userPlus", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER"] },
  { section: "care", to: "/patients", key: "nav.directory", icon: "list", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"], hideIf: "register" },
  { section: "care", to: "/screening/new", key: "nav.oralScreening", icon: "stethoscope", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER"] },
  { section: "care", to: "/screening/new", key: "nav.imageUpload", icon: "camera", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER"], duplicateOf: "/screening/new" },
  { section: "care", to: "/ai-results", key: "nav.aiAnalysis", icon: "sparkles", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "care", to: "/reviews", key: "nav.clinicalReview", icon: "clipboardCheck", roles: ["MEDICAL_OFFICER"] },
  { section: "care", to: "/screening-history", key: "screeningHistory", icon: "clipboard", roles: ["HEALTH_WORKER"] },
  { section: "coordination", to: "/referrals", key: "referrals", icon: "referral", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "coordination", to: "/appointments", key: "appointments", icon: "calendar", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "coordination", to: "/telemedicine", key: "nav.videoConsult", icon: "video", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "coordination", to: "/diagnostics", key: "nav.diagnosticsTx", icon: "flask", roles: ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"] },
  { section: "coordination", to: "/follow-ups", key: "nav.followUps", icon: "clock", roles: ["HEALTH_WORKER"] },
  { section: "coordination", to: "/navigation", key: "nav.patientNav", icon: "phone", roles: ["NAVIGATOR", "MEDICAL_OFFICER"] },
  { section: "insights", to: "/reports", key: "nav.reports", icon: "barChart", roles: "ALL" },
  { section: "insights", to: "/district", key: "district", icon: "activity", roles: ["DISTRICT_ADMIN"] },
  { section: "insights", to: "/system", key: "nav.system", icon: "monitor", roles: ["DISTRICT_ADMIN"] },
  { section: "admin", to: "/users", key: "users", icon: "settings", roles: ["DISTRICT_ADMIN"] },
  { section: "admin", to: "/audit", key: "auditLogs", icon: "list", roles: ["DISTRICT_ADMIN"] },
  { section: "account", to: "/alerts", key: "notifications", icon: "bell", roles: "ALL" },
  { section: "account", to: "/sync", key: "syncCenter", icon: "refresh", roles: "ALL" },
  { section: "account", to: "/security", key: "nav.settings", icon: "cog", roles: "ALL" },
];

const SECTIONS = ["overview", "care", "coordination", "insights", "admin", "account"];

function allowed(item, role) {
  return item.roles === "ALL" || item.roles.includes(role);
}

function Sidebar(props) {
  const { user } = useAuth();
  const { t } = useLang();
  const location = useLocation();
  const seen = {};
  const items = MENU.filter(function (m) {
    if (!allowed(m, user.role)) return false;
    if (m.hideIf) return false;
    if (m.duplicateOf && seen[m.duplicateOf]) return false;
    seen[m.to] = true;
    return true;
  });

  return (
    <aside className={"sidebar" + (props.open ? " open" : "") + (props.collapsed ? " collapsed" : "")}>
      <div className="sidebar-brand">
        <img src={logo} alt="" width="36" height="36" />
        {!props.collapsed && (
          <span>
            <strong>{t("appName")}</strong>
            <small>{t("brand.portal")}</small>
          </span>
        )}
      </div>
      <nav className="sidebar-nav" aria-label={t("mainNav")}>
        {SECTIONS.map(function (section) {
          const group = items.filter(function (m) { return m.section === section; });
          if (!group.length) return null;
          return (
            <div key={section} className="sidebar-section">
              {!props.collapsed && <p className="sidebar-label">{t("nav.section." + section)}</p>}
              {group.map(function (m) {
                const path = m.to.split("?")[0];
                return (
                  <NavLink
                    key={m.key + m.to}
                    to={m.to}
                    end={m.end}
                    title={t(m.key)}
                    className={function (x) {
                      const active = x.isActive || (!m.end && location.pathname.startsWith(path) && path !== "/");
                      return "sidebar-link" + (active ? " active" : "");
                    }}
                    onClick={props.onClose}
                  >
                    <Icon name={m.icon} size={18} />
                    {!props.collapsed && <span>{t(m.key)}</span>}
                  </NavLink>
                );
              })}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
export default Sidebar;
