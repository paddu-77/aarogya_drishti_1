import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import Icon from "./Icon";

// Staff area guard. Logged-out users go to the staff login, patients go to their own portal,
// and staff roles that may not open the page see an access-denied message.
// The backend enforces the same rules on every API call; this only keeps the UI consistent.
function ProtectedRoute(props) {
  const { user } = useAuth();
  const { t } = useLang();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "PATIENT") return <Navigate to="/patient" replace />;
  if (props.roles && !props.roles.includes(user.role)) {
    return (
      <div className="card access-denied" role="alert">
        <Icon name="lock" size={28} />
        <h2>{t("accessDenied")}</h2>
        <p className="muted">{t("accessDeniedText")}</p>
        <Link className="btn btn-primary" to="/">{t("backToDashboard")}</Link>
      </div>
    );
  }
  return props.children;
}

// Patient portal guard: only patient sessions; staff are sent back to their dashboard.
export function PatientRoute(props) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/patient/login" replace />;
  if (user.role !== "PATIENT") return <Navigate to="/" replace />;
  return props.children;
}

export default ProtectedRoute;
