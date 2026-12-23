// Axios instance: adds the JWT to every request and handles expired sessions
import axios from "axios";

export const API_URL = import.meta.env.DEV ? "/api" : (import.meta.env.VITE_API_URL || "/api");
const api = axios.create({ baseURL: API_URL, timeout: 60000 });

api.interceptors.request.use(function (config) {
  const token = localStorage.getItem("ad_token");
  if (token) config.headers.Authorization = "Bearer " + token;
  return config;
});

function isPatientSession() {
  try { return JSON.parse(localStorage.getItem("ad_user") || "null").role === "PATIENT"; } catch (e) { return false; }
}

api.interceptors.response.use(
  function (res) { return res; },
  function (error) {
    const url = (error.config && error.config.url) || "";
    const isLoginCall = url.includes("/auth/login") || url.includes("/auth/mfa/verify") || url.includes("/patient-auth/");
    const responseCode = error.response && error.response.data && error.response.data.code;
    const isExpectedReauthenticationFailure = responseCode === "REAUTHENTICATION_FAILED";
    const isVideoMeetingTokenFailure = responseCode === "VIDEO_TOKEN_INVALID";
    const currentToken = localStorage.getItem("ad_token");
    const requestAuthorization = error.config && error.config.headers &&
      (error.config.headers.Authorization || error.config.headers.authorization);
    if (error.response && error.response.status === 401 && !isLoginCall && !isExpectedReauthenticationFailure && !isVideoMeetingTokenFailure &&
        currentToken && requestAuthorization === "Bearer " + currentToken) {
      const loginPage = isPatientSession() ? "/patient/login" : "/login";
      localStorage.removeItem("ad_token");
      localStorage.removeItem("ad_user");
      window.dispatchEvent(new Event("aarogya:session-expired"));
      window.location.href = loginPage + "?expired=1";
    }
    return Promise.reject(error);
  }
);

// Server messages are fixed English strings; "srv.<message>" keys in the dictionaries translate them.
function translateServerMessage(message, t) {
  const exact = t("srv." + message);
  if (exact !== "srv." + message) return exact;
  let m = /^Patient already registered with ID (\S+)$/.exec(message);
  if (m) return t("srv.patientDuplicate", { code: m[1] });
  m = /^Missing required fields: (.+)$/.exec(message);
  if (m) return t("srv.missingFields", { fields: m[1] });
  m = /^Invalid value: /.exec(message);
  if (m) return t("srv.invalidValue");
  return message;
}

// Converts any axios error into a readable message. Pass t() to get it in the selected language:
// API error codes, fixed server messages and network errors are all translated.
export function errorMessage(error, t) {
  const tr = function (key, fallback, vars) { return t ? t(key, vars) : fallback; };
  const data = error && error.response && error.response.data;
  if (data && data.code && t) {
    const key = "err." + data.code;
    const text = t(key, { n: data.attempts_left, s: data.retry_after });
    if (text !== key) return text;
  }
  if (error && error.response) {
    const status = error.response.status;
    if (data && data.message) return t ? translateServerMessage(data.message, t) : data.message;
    if (t && status === 403) return t("err.forbidden");
    if (t && status === 401) return t("err.unauthorized");
    return tr("err.generic", "Something went wrong (" + status + ")", { status: status });
  }
  if (error && error.code === "ECONNABORTED") return tr("err.timeout", "Request timed out. Check your connection.");
  return tr("err.network", "Network error: cannot reach the server.");
}

export default api;
