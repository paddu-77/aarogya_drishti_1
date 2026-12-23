import { createContext, useContext, useEffect, useState } from "react";
import api from "./api";
import { readTokenClaims, tokenExpiryMs } from "./offlineStore";

const AuthContext = createContext(null);

function readSavedSession() {
  try {
    const token = localStorage.getItem("ad_token");
    const user = JSON.parse(localStorage.getItem("ad_user") || "null");
    const claims = readTokenClaims(token);
    if (token && user && user.id && user.role && claims && String(claims.id) === String(user.id) && claims.role === user.role) {
      return { token: token, user: user };
    }
    if (token || user) {
      localStorage.removeItem("ad_token");
      localStorage.removeItem("ad_user");
    }
    return { token: "", user: null };
  } catch (e) { return { token: "", user: null }; }
}

export function AuthProvider(props) {
  const [initialSession] = useState(readSavedSession);
  const [user, setUser] = useState(initialSession.user);
  const [sessionToken, setSessionToken] = useState(initialSession.token);

  useEffect(function () {
    let syncTimer;
    function syncSavedSession() {
      const saved = readSavedSession();
      setSessionToken(saved.token);
      setUser(saved.user);
    }
    function scheduleSync() {
      window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(syncSavedSession, 0);
    }
    function handleExpired() {
      setSessionToken("");
      setUser(null);
    }
    window.addEventListener("storage", scheduleSync);
    window.addEventListener("aarogya:session-expired", handleExpired);
    return function () {
      window.clearTimeout(syncTimer);
      window.removeEventListener("storage", scheduleSync);
      window.removeEventListener("aarogya:session-expired", handleExpired);
    };
  }, []);

  useEffect(function () {
    const expiresAt = tokenExpiryMs(sessionToken);
    if (!sessionToken || !expiresAt) return undefined;
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = window.setTimeout(function () {
      if (localStorage.getItem("ad_token") !== sessionToken) return;
      localStorage.removeItem("ad_token");
      localStorage.removeItem("ad_user");
      setSessionToken("");
      setUser(null);
      window.dispatchEvent(new Event("aarogya:session-expired"));
    }, delay);
    return function () { window.clearTimeout(timer); };
  }, [sessionToken]);

  function startSession(token, sessionUser) {
    localStorage.setItem("ad_user", JSON.stringify(sessionUser));
    localStorage.setItem("ad_token", token);
    setUser(sessionUser);
    setSessionToken(token);
    return sessionUser;
  }

  // Healthcare staff: email + password. Accounts with MFA get { mfaRequired, mfaToken } and no session yet.
  async function login(email, password) {
    const res = await api.post("/auth/login", { email: email, password: password });
    if (res.data.mfa_required) return { mfaRequired: true, mfaToken: res.data.mfa_token };
    return startSession(res.data.token, res.data.user);
  }

  // Second step for MFA accounts: the short-lived mfaToken from login + the 6-digit authenticator code
  async function verifyMfa(mfaToken, code, recoveryCode) {
    const body = { mfa_token: mfaToken };
    if (recoveryCode) body.recovery_code = code;
    else body.code = code;
    const res = await api.post("/auth/mfa/verify", body);
    return startSession(res.data.token, res.data.user);
  }

  // Keeps the cached user in step with server changes (e.g. MFA turned on/off)
  function updateUser(changes) {
    if (!user) return;
    const next = Object.assign({}, user, changes);
    localStorage.setItem("ad_user", JSON.stringify(next));
    setUser(next);
  }

  // Patients: called after /patient-auth/verify-otp or /select-profile returns a token
  function startPatientSession(data) {
    return startSession(data.token, data.user);
  }

  // Always clear the local session; tell the login page if server-side revocation was unavailable.
  async function logout() {
    const loginPage = user && user.role === "PATIENT" ? "/patient/login" : "/login";
    const token = localStorage.getItem("ad_token");
    const revocation = token
      ? api.post("/auth/logout", null, { timeout: 5000, headers: { Authorization: "Bearer " + token } })
        .then(function () { return false; }).catch(function () { return true; })
      : Promise.resolve(false);
    localStorage.removeItem("ad_token");
    localStorage.removeItem("ad_user");
    setSessionToken("");
    setUser(null);
    return { loginPage: loginPage, revokeFailed: await revocation };
  }

  return (
    <AuthContext.Provider key={sessionToken} value={{ user: user, login: login, verifyMfa: verifyMfa, updateUser: updateUser, startPatientSession: startPatientSession, logout: logout }}>
      {props.children}
    </AuthContext.Provider>
  );
}

export function useAuth() { return useContext(AuthContext); }

export const STAFF_ROLES = ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR", "DISTRICT_ADMIN"];
