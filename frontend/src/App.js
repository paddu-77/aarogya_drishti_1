import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import ProtectedRoute, { PatientRoute } from "./components/ProtectedRoute";
import { useAuth } from "./services/AuthContext";
import Layout from "./components/Layout";
import { useLang } from "./translations/LanguageContext";

const LoginPage = lazy(() => import("./pages/LoginPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const ScreeningHistoryPage = lazy(() => import("./pages/ScreeningHistoryPage"));
const HealthWorkerFollowUpsPage = lazy(() => import("./pages/HealthWorkerFollowUpsPage"));
const PatientsPage = lazy(() => import("./pages/PatientsPage"));
const PatientProfilePage = lazy(() => import("./pages/PatientProfilePage"));
const NewScreeningPage = lazy(() => import("./pages/NewScreeningPage"));
const AiResultsPage = lazy(() => import("./pages/AiResultsPage"));
const ReviewsPage = lazy(() => import("./pages/ReviewsPage"));
const CaseReviewPage = lazy(() => import("./pages/CaseReviewPage"));
const ReferralsPage = lazy(() => import("./pages/ReferralsPage"));
const ReferralDetailPage = lazy(() => import("./pages/ReferralDetailPage"));
const AppointmentsPage = lazy(() => import("./pages/AppointmentsPage"));
const TelemedicinePage = lazy(() => import("./pages/TelemedicinePage"));
const DiagnosticsPage = lazy(() => import("./pages/DiagnosticsPage"));
const NavigationPage = lazy(() => import("./pages/NavigationPage"));
const DistrictPage = lazy(() => import("./pages/DistrictPage"));
const UsersPage = lazy(() => import("./pages/UsersPage"));
const AuditLogPage = lazy(() => import("./pages/AuditLogPage"));
const SyncCenterPage = lazy(() => import("./pages/SyncCenterPage"));
const SecurityPage = lazy(() => import("./pages/SecurityPage"));
const SystemMonitorPage = lazy(() => import("./pages/SystemMonitorPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const StaffAlertsPage = lazy(() => import("./pages/StaffAlertsPage"));
const PatientLoginPage = lazy(() => import("./pages/patient/PatientLoginPage"));
const PatientLayout = lazy(() => import("./pages/patient/PatientLayout"));
const PatientHomePage = lazy(() => import("./pages/patient/PatientHomePage"));
const MyProfilePage = lazy(() => import("./pages/patient/MyProfilePage"));
const MyAppointmentsPage = lazy(() => import("./pages/patient/MyAppointmentsPage"));
const BookAppointmentPage = lazy(() => import("./pages/patient/BookAppointmentPage"));
const MyScreeningsPage = lazy(() => import("./pages/patient/MyScreeningsPage"));
const ScreeningReportPage = lazy(() => import("./pages/patient/ScreeningReportPage"));
const MyReferralsPage = lazy(() => import("./pages/patient/MyReferralsPage"));
const MyDiagnosticsPage = lazy(() => import("./pages/patient/MyDiagnosticsPage"));
const MyFollowUpsPage = lazy(() => import("./pages/patient/MyFollowUpsPage"));
const NotificationsPage = lazy(() => import("./pages/patient/NotificationsPage"));
const ImageReplacementPage = lazy(() => import("./pages/patient/ImageReplacementPage"));
const HelpPage = lazy(() => import("./pages/patient/HelpPage"));

// Role groups used for protected routes
const CLINICAL = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"];
const CAPTURE = ["HEALTH_WORKER", "MEDICAL_OFFICER"];
const STAFF = CLINICAL.concat(["DISTRICT_ADMIN"]);

// Unknown URLs go to the right home for whoever is logged in
function Fallback() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.role === "PATIENT" ? "/patient" : "/"} replace />;
}

function StaffHome() {
  return <DashboardPage />;
}

function RouteLoading() {
  const { t } = useLang();
  return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
}

function App() {
  return (
    <Suspense fallback={<RouteLoading />}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/patient/login" element={<PatientLoginPage />} />
      <Route path="/patient" element={<PatientRoute><PatientLayout /></PatientRoute>}>
        <Route index element={<PatientHomePage />} />
        <Route path="profile" element={<MyProfilePage />} />
        <Route path="appointments" element={<MyAppointmentsPage />} />
        <Route path="book" element={<BookAppointmentPage />} />
        <Route path="screenings" element={<MyScreeningsPage mode="history" />} />
        <Route path="screenings/:id" element={<ScreeningReportPage />} />
        <Route path="reports" element={<MyScreeningsPage mode="reports" />} />
        <Route path="referrals" element={<MyReferralsPage />} />
        <Route path="diagnostics" element={<MyDiagnosticsPage />} />
        <Route path="follow-ups" element={<MyFollowUpsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="image-replacements/:requestId" element={<ImageReplacementPage />} />
        <Route path="help" element={<HelpPage />} />
      </Route>
      <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route path="/" element={<StaffHome />} />
        <Route path="/patients" element={<ProtectedRoute roles={CLINICAL}><PatientsPage /></ProtectedRoute>} />
        <Route path="/patients/:id" element={<ProtectedRoute roles={CLINICAL}><PatientProfilePage /></ProtectedRoute>} />
        <Route path="/screening/new" element={<ProtectedRoute roles={CAPTURE}><NewScreeningPage /></ProtectedRoute>} />
        <Route path="/screening-history" element={<ProtectedRoute roles={["HEALTH_WORKER"]}><ScreeningHistoryPage /></ProtectedRoute>} />
        <Route path="/follow-ups" element={<ProtectedRoute roles={["HEALTH_WORKER"]}><HealthWorkerFollowUpsPage /></ProtectedRoute>} />
        <Route path="/ai-results" element={<ProtectedRoute roles={CLINICAL}><AiResultsPage /></ProtectedRoute>} />
        <Route path="/reviews" element={<ProtectedRoute roles={["MEDICAL_OFFICER"]}><ReviewsPage /></ProtectedRoute>} />
        <Route path="/cases/:id" element={<ProtectedRoute roles={CLINICAL}><CaseReviewPage /></ProtectedRoute>} />
        <Route path="/referrals" element={<ProtectedRoute roles={CLINICAL}><ReferralsPage /></ProtectedRoute>} />
        <Route path="/referrals/:id" element={<ProtectedRoute roles={CLINICAL}><ReferralDetailPage /></ProtectedRoute>} />
        <Route path="/appointments" element={<ProtectedRoute roles={CLINICAL}><AppointmentsPage /></ProtectedRoute>} />
        <Route path="/telemedicine" element={<ProtectedRoute roles={CLINICAL}><TelemedicinePage /></ProtectedRoute>} />
        <Route path="/diagnostics" element={<ProtectedRoute roles={CLINICAL}><DiagnosticsPage /></ProtectedRoute>} />
        <Route path="/navigation" element={<ProtectedRoute roles={["NAVIGATOR", "MEDICAL_OFFICER"]}><NavigationPage /></ProtectedRoute>} />
        <Route path="/district" element={<ProtectedRoute roles={["DISTRICT_ADMIN"]}><DistrictPage /></ProtectedRoute>} />
        <Route path="/users" element={<ProtectedRoute roles={["DISTRICT_ADMIN"]}><UsersPage /></ProtectedRoute>} />
        <Route path="/audit" element={<ProtectedRoute roles={["DISTRICT_ADMIN"]}><AuditLogPage /></ProtectedRoute>} />
        <Route path="/reports" element={<ProtectedRoute roles={STAFF}><ReportsPage /></ProtectedRoute>} />
        <Route path="/system" element={<ProtectedRoute roles={["DISTRICT_ADMIN"]}><SystemMonitorPage /></ProtectedRoute>} />
        <Route path="/alerts" element={<ProtectedRoute roles={STAFF}><StaffAlertsPage /></ProtectedRoute>} />
        <Route path="/sync" element={<ProtectedRoute roles={STAFF}><SyncCenterPage /></ProtectedRoute>} />
        <Route path="/security" element={<SecurityPage />} />
      </Route>
      <Route path="*" element={<Fallback />} />
    </Routes>
    </Suspense>
  );
}
export default App;
