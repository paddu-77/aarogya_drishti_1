// Background sync of the offline outbox (see offlineStore.js). Jobs run one at a time, oldest first, under a lock.
// Job types:
//   patient   { client_uuid, data }                      -> POST /patients
//   screening { client_uuid, patient: {server_id}|{client_uuid}, consents, habits, notes, symptoms, photos, submit }
// Step progress is saved after every step, so a retry never repeats a non-idempotent step (consents) and client_uuid
// makes every create call safe to replay. Status: pending | syncing | synced | failed | waiting_login.
import axios from "axios";
import api, { errorMessage } from "./api";
import * as store from "./offlineStore";

export const STATUSES = ["pending", "syncing", "waiting_login", "failed", "conflict", "synced"];
export const BACKOFF_SECONDS = [30, 60, 120, 300];
const MAX_BACKOFF_SECONDS = 900;
const MAX_AUTOMATIC_ATTEMPTS = 8;
const KEEP_SYNCED = 50;
const INTERVAL_MS = 60000;

// Separate client without the redirect-on-401 interceptor of api.js: a background 401 must not throw the user out
// of the screen they are working in. It marks the jobs waiting_login instead.
const client = axios.create({ baseURL: api.defaults.baseURL, timeout: 60000 });
client.interceptors.request.use(function (config) {
  const hasAuthorization = config.headers.Authorization || config.headers.authorization;
  const token = localStorage.getItem("ad_token");
  if (!hasAuthorization && token) config.headers.Authorization = "Bearer " + token;
  return config;
});

// ---------- Pure helpers (unit-tested without a browser) ----------
export function backoffDelayMs(attempts) {
  const i = Math.max(1, attempts) - 1;
  return 1000 * (i < BACKOFF_SECONDS.length ? BACKOFF_SECONDS[i] : MAX_BACKOFF_SECONDS);
}

// Errors raised by this module itself carry a translation key
function localError(i18nKey, retry, login) {
  const e = new Error(i18nKey);
  e.i18nKey = i18nKey;
  e.retry = !!retry;
  e.login = !!login;
  return e;
}

export function isNetworkError(err) {
  return !!err && !err.response && !err.i18nKey && (!!err.request || err.code === "ERR_NETWORK" || err.code === "ECONNABORTED");
}

// "retry" (network, 5xx, 429), "login" (401) or "failed" (needs user action: 400/403/404/409 ...)
export function classifyError(err) {
  if (err && err.conflict) return "conflict";
  if (err && err.i18nKey) return err.retry ? "retry" : "failed";
  const res = err && err.response;
  if (!res) return "retry";
  if (res.status === 401) return "login";
  if (res.status === 409 && res.data && ["SYNC_ID_CONFLICT", "DUPLICATE_PATIENT"].includes(res.data.code)) return "conflict";
  if (res.status === 429 || res.status >= 500) return "retry";
  return "failed";
}

function requestEndpoint(err) {
  const config = err && err.config;
  if (!config || !config.url) return null;
  const requestUrl = String(config.url).split(/[?#]/, 1)[0];
  if (/^https?:\/\//i.test(requestUrl)) return requestUrl;
  const baseUrl = String(config.baseURL || "").replace(/\/+$/, "");
  const endpoint = baseUrl + "/" + requestUrl.replace(/^\/+/, "");
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  return typeof window !== "undefined" ? window.location.origin + endpoint : endpoint;
}

// Stored with the job; translated at render time by describeError
export function errorRecord(err) {
  if (err && err.i18nKey) return { i18nKey: err.i18nKey };
  const res = err && err.response;
  const data = (res && res.data) || {};
  return {
    status: res ? res.status : null,
    code: data.code || (!res && err && err.code) || null,
    message: typeof data.message === "string" ? data.message.slice(0, 300) : null,
    endpoint: res && res.status === 404 ? requestEndpoint(err) : null,
    missing: Array.isArray(data.missing) ? data.missing : undefined,
  };
}

export function describeError(rec, t) {
  if (!rec) return "";
  if (rec.i18nKey) return t(rec.i18nKey);
  if (rec.status === 401) return t("off.err.unauthorized");
  if (rec.status === 403) return t("off.err.forbidden");
  if (rec.status >= 500 || rec.status === 429) return t("off.err.serverUnavailable", { status: rec.status });
  if (rec.status === 404 && /^route not found$/i.test(rec.message || "")) {
    return t("off.err.routeNotFound", { url: rec.endpoint || "" });
  }
  if (!rec.status && (rec.code === "ERR_NETWORK" || rec.code === "ECONNABORTED")) {
    return rec.code === "ECONNABORTED" ? t("off.err.timeout") : t("off.err.offline");
  }
  if (rec.status) return errorMessage({ response: { status: rec.status, data: { code: rec.code || undefined, message: rec.message || undefined } } }, t);
  return errorMessage({ code: rec.code }, t);
}

// Job fields after a failed attempt
export function failurePatch(job, err, now) {
  const kind = classifyError(err);
  const attempts = (job.attempts || 0) + 1;
  const patch = { attempts: attempts, lastError: errorRecord(err), lastAttemptAt: now };
  if (kind === "conflict") return Object.assign(patch, { status: "conflict", nextRetryAt: null });
  if (err && err.login) return Object.assign(patch, { status: "waiting_login", nextRetryAt: null });
  if (kind === "login") return Object.assign(patch, { status: "waiting_login", nextRetryAt: null });
  if (kind === "failed") return Object.assign(patch, { status: "failed", nextRetryAt: null });
  if (attempts >= MAX_AUTOMATIC_ATTEMPTS) return Object.assign(patch, { status: "failed", nextRetryAt: null, retryExhausted: true });
  return Object.assign(patch, { status: "pending", nextRetryAt: now + backoffDelayMs(attempts) });
}

// opts.force ignores the backoff time (manual "Sync now", coming back online)
export function isDue(job, now, opts) {
  const o = opts || {};
  if (job.status === "pending" || job.status === "syncing") return !!o.force || !job.nextRetryAt || job.nextRetryAt <= now;
  if (job.status === "waiting_login") return !!o.loggedIn;
  return false;
}

export function countJobs(jobs) {
  const counts = { total: 0 };
  STATUSES.forEach(function (s) { counts[s] = 0; });
  (jobs || []).forEach(function (j) { counts[j.status] = (counts[j.status] || 0) + 1; counts.total++; });
  counts.unsynced = counts.total - counts.synced;
  return counts;
}

export function buildImageForm(photo) {
  const form = new FormData();
  const ext = photo.blob && photo.blob.type === "image/png" ? ".png" : ".jpg";
  form.append("image", photo.blob, photo.file_name || "photo-" + photo.client_uuid + ext);
  form.append("oral_view", photo.oral_view);
  if (photo.body_site) form.append("body_site", photo.body_site);
  if (photo.annotation) form.append("annotation", JSON.stringify(photo.annotation));
  form.append("quality_status", photo.quality_status || "PENDING");
  form.append("quality_flags", JSON.stringify(photo.quality_flags || []));
  if (photo.quality_metrics) form.append("quality_metrics", JSON.stringify(photo.quality_metrics));
  if (photo.quality_notes) form.append("quality_notes", photo.quality_notes);
  if (photo.sha256) form.append("sha256", photo.sha256);
  form.append("client_uuid", photo.client_uuid);
  return form;
}

function sessionHttp(token, ownerId, ownerRole) {
  function configWithToken(config) {
    if (store.currentUserId() !== ownerId || localStorage.getItem("ad_token") !== token) {
      throw localError("off.err.sessionChanged", false, true);
    }
    if (ownerRole && store.currentUserRole() !== ownerRole) {
      const e = localError("off.err.ownerChanged");
      e.conflict = true;
      throw e;
    }
    return Object.assign({}, config || {}, { headers: Object.assign({}, config && config.headers, { Authorization: "Bearer " + token }) });
  }
  return {
    get: function (url, config) { return client.get(url, configWithToken(config)); },
    post: function (url, body, config) { return client.post(url, body, configWithToken(config)); },
    put: function (url, body, config) { return client.put(url, body, configWithToken(config)); },
  };
}

// ---------- Job runners (ctx = { http, save(progress), resolvePatient(job) }) ----------
export async function runPatientJob(job, ctx) {
  const res = await ctx.http.post("/patients", Object.assign({}, job.data, { client_uuid: job.client_uuid }));
  return { server_id: res.data.id, patient_code: res.data.patient_code, replayed: !!res.data.sync_replayed, patient: res.data };
}

export async function runScreeningJob(job, ctx) {
  const p = Object.assign({ uploaded: {} }, job.progress);
  async function done(patch) { Object.assign(p, patch); await ctx.save(Object.assign({}, p)); }

  if (!p.patientId) await done({ patientId: await ctx.resolvePatient(job) });
  const pid = p.patientId;

  if (!p.consentsDone) {
    const c = job.consents || {};
    const wanted = c.purposes || [];
    if (wanted.length) {
      // Consent rows are append-only, so only purposes not already given are posted
      const cur = await ctx.http.get("/patients/" + pid + "/consents");
      const status = (cur.data && cur.data.status) || {};
      const missing = wanted.filter(function (x) { return !status[x]; });
      if (missing.length) {
        const clientIds = {};
        missing.forEach(function (purpose) { if (c.client_uuids && c.client_uuids[purpose]) clientIds[purpose] = c.client_uuids[purpose]; });
        await ctx.http.post("/patients/" + pid + "/consents", { purposes: missing, client_uuids: clientIds, consent_given: true, language: c.language,
          version: c.version, witness_name: c.witness_name || null });
      }
    }
    await done({ consentsDone: true });
  }

  if (!p.screeningId) {
    const r = await ctx.http.post("/screenings", { patient_id: pid, client_uuid: job.client_uuid });
    await done({ screeningId: r.data.id });
  }
  const sid = p.screeningId;

  if (!p.habitsDone) {
    await ctx.http.put("/screenings/" + sid + "/habits", { habits: job.habits || [], notes: job.notes || "" });
    await done({ habitsDone: true });
  }
  if (!p.symptomsDone) {
    await ctx.http.put("/screenings/" + sid + "/symptoms", { symptoms: job.symptoms || [] });
    await done({ symptomsDone: true });
  }

  for (const photo of job.photos || []) {
    if (p.uploaded[photo.client_uuid]) continue;
    if (!photo.blob) throw localError("off.err.photoMissing");
    const r = await ctx.http.post("/screenings/" + sid + "/images", buildImageForm(photo));
    await done({ uploaded: Object.assign({}, p.uploaded, { [photo.client_uuid]: r.data.id }) });
  }

  if (job.analyze !== false && !p.analyzeDone) {
    try {
      await ctx.http.post("/screenings/" + sid + "/analyze", { only_new: true }, { timeout: 600000 });
      await done({ analyzeDone: true });
    } catch (err) {
      // The AI step is advisory: a server-side AI error must not block the submission for Medical Officer review
      const st = err && err.response ? err.response.status : 0;
      if (!st || st === 401 || st === 429) throw err;
      await done({ analyzeDone: true, analyzeError: errorRecord(err) });
    }
  }

  if (job.submit && !p.submitted) {
    await ctx.http.post("/screenings/" + sid + "/submit");
    await done({ submitted: true });
  }
  return { patient_id: pid, screening_id: sid, image_ids: Object.values(p.uploaded), submitted: !!p.submitted, analyzeError: p.analyzeError || null };
}

// ---------- Change events ----------
const listeners = new Set();
const state = { running: false, lastRunAt: null, backendAvailable: null };
let channel = null;

function emit() { listeners.forEach(function (fn) { try { fn(state); } catch (e) { /* listener error */ } }); }
function emitSyncComplete() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aarogya:sync-complete"));
  if (channel) channel.postMessage("sync-complete");
}
export function notify() {
  emit();
  if (channel) channel.postMessage("changed");
}
export function subscribe(fn) {
  listeners.add(fn);
  return function () { listeners.delete(fn); };
}
export function getState() { return Object.assign({}, state); }

export async function probeBackend() {
  if (!navigator.onLine) {
    state.backendAvailable = false;
    state.lastError = { i18nKey: "off.err.offline" };
    notify();
    return false;
  }
  try {
    let response;
    try {
      response = await client.get("/health/live", { timeout: 8000 });
    } catch (err) {
      // Older deployments may not yet expose the lightweight readiness route.
      if (!err.response || err.response.status !== 404) throw err;
      response = await client.get("/health", { timeout: 8000 });
    }
    state.backendAvailable = response.status === 200 && response.data && response.data.database_connected === true;
    state.lastError = state.backendAvailable ? null : { i18nKey: "off.err.serverUnavailable" };
  } catch (err) {
    state.backendAvailable = false;
    state.lastError = errorRecord(err);
  }
  notify();
  return state.backendAvailable;
}

// ---------- Engine ----------
let rejectedToken = null; // token that got a 401; jobs wait until the user signs in again
let runPromise = null;
let rerun = null; // a request that arrived while a run was in progress

function byCreated(a, b) { return (a.createdAt || 0) - (b.createdAt || 0); }

async function resolvePatient(job) {
  const ref = job.patient || {};
  if (ref.server_id) return ref.server_id;
  const jobs = await store.listJobs();
  const pj = jobs.find(function (j) { return j.type === "patient" && j.client_uuid === ref.client_uuid; });
  if (pj && pj.status === "synced" && pj.result) return pj.result.server_id;
  if (!pj) throw localError("off.err.patientMissing");
  if (pj.status === "failed") throw localError("off.err.patientFailed", true);
  if (pj.status === "conflict") {
    const err = localError("off.err.patientFailed");
    err.conflict = true;
    throw err;
  }
  throw localError("off.err.patientPending", true);
}

// After an offline patient syncs, screenings that point at it get the server id (the patient job may later be pruned)
async function linkDependents(patientJob, result) {
  const jobs = await store.listJobs();
  for (const j of jobs) {
    if (j.type === "screening" && j.patient && j.patient.client_uuid === patientJob.client_uuid && !j.patient.server_id) {
      const patch = { patient: Object.assign({}, j.patient, { server_id: result.server_id }) };
      if (j.status === "failed" && j.lastError && ["off.err.patientFailed", "off.err.patientPending"].includes(j.lastError.i18nKey)) {
        Object.assign(patch, { status: "pending", attempts: 0, retryExhausted: false, nextRetryAt: null, lastError: null });
      }
      await store.updateJob(j.id, patch);
    }
  }
  try { await store.cachePatients([result.patient]); } catch (e) { /* cache is optional */ }
}

async function processJob(job, token, ownerId, ownerRole) {
  if ((job.creatorId && job.creatorId !== ownerId) || (job.creatorRole && job.creatorRole !== ownerRole)) {
    await store.updateJob(job.id, {
      status: "conflict", nextRetryAt: null,
      lastError: { code: "SYNC_OWNER_ROLE_CHANGED", message: "This record was created under a different account role and was not uploaded" },
    });
    return "next";
  }
  let current = await store.updateJob(job.id, { status: "syncing" });
  if (!current) return "next";
  notify();
  try {
    const http = sessionHttp(token, ownerId, ownerRole);
    let result;
    if (current.type === "patient") {
      result = await runPatientJob(current, { http: http });
      await linkDependents(current, result);
      result = { server_id: result.server_id, patient_code: result.patient_code, replayed: result.replayed };
    } else if (current.type === "screening") {
      result = await runScreeningJob(current, {
        http: http,
        resolvePatient: resolvePatient,
        save: async function (progress) {
          // Photo bytes are deleted as soon as the server has them
          const photos = (current.photos || []).map(function (ph) { return progress.uploaded && progress.uploaded[ph.client_uuid] ? Object.assign({}, ph, { blob: null }) : ph; });
          current = (await store.updateJob(current.id, { progress: progress, photos: photos })) || current;
          notify();
        },
      });
    } else {
      throw localError("off.err.unknownJob");
    }
    const saved = await store.updateJob(current.id, { status: "synced", syncedAt: Date.now(), result: result, lastError: null, nextRetryAt: null, retryExhausted: false });
    if (saved) emitSyncComplete();
    return "next";
  } catch (err) {
    const patch = failurePatch(current, err, Date.now());
    await store.updateJob(current.id, patch);
    if (patch.status === "waiting_login") { rejectedToken = token; return "stop"; }
    if (!err || (!err.response && !err.i18nKey)) return "stop"; // the server is unreachable: try again later
    return "next";
  }
}

async function pruneSynced() {
  const synced = (await store.listJobs()).filter(function (j) { return j.status === "synced"; })
    .sort(function (a, b) { return (b.syncedAt || 0) - (a.syncedAt || 0); });
  for (const j of synced.slice(KEEP_SYNCED)) await store.removeJob(j.id);
}

async function runOnce(opts) {
  const ownerId = store.currentUserId();
  const ownerRole = store.currentUserRole();
  if (!store.isAvailable() || !ownerId || !["HEALTH_WORKER", "MEDICAL_OFFICER"].includes(ownerRole)) return;
  const token = localStorage.getItem("ad_token");
  const loggedIn = !!token && token !== rejectedToken;
  state.running = true;
  state.lastError = null;
  notify();
  try {
    if (!(await probeBackend())) return;
    const jobs = (await store.listJobs()).sort(byCreated);
    for (const job of jobs) {
      if (!isDue(job, Date.now(), { force: opts.force, loggedIn: loggedIn })) continue;
      if (!loggedIn) {
        if (job.status !== "waiting_login") await store.updateJob(job.id, { status: "waiting_login" });
        continue;
      }
      const outcome = await processJob(job, token, ownerId, ownerRole);
      notify();
      if (outcome === "stop") break;
    }
    await pruneSynced();
  } finally {
    state.running = false;
    state.lastRunAt = Date.now();
    notify();
  }
}

// One run at a time in this tab; navigator.locks (where available) also stops two tabs syncing together
export function syncNow(opts) {
  const o = opts || {};
  if (runPromise) {
    rerun = { force: !!o.force || !!(rerun && rerun.force) };
    return runPromise;
  }
  const task = function () {
    return runOnce(o).catch(function (e) {
      state.lastError = errorRecord(e);
      notify();
    });
  };
  const locked = navigator.locks && navigator.locks.request
    ? navigator.locks.request("aarogya-sync", { ifAvailable: true }, function (lock) { return lock ? task() : null; })
    : task();
  runPromise = Promise.resolve(locked).finally(function () {
    runPromise = null;
    if (rerun) { const next = rerun; rerun = null; setTimeout(function () { syncNow(next); }, 0); }
  });
  return runPromise;
}

let started = false;
export function startSyncEngine() {
  if (started || typeof window === "undefined") return;
  started = true;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("aarogya-sync");
    channel.onmessage = function (event) {
      emit();
      if (event.data === "sync-complete" && typeof window !== "undefined") window.dispatchEvent(new Event("aarogya:sync-complete"));
    };
  }
  window.addEventListener("online", function () { notify(); syncNow({ force: true }); });
  window.addEventListener("offline", notify);
  setInterval(function () { if (navigator.onLine) syncNow(); }, INTERVAL_MS);
  syncNow();
}

// ---------- Actions used by the UI ----------
export async function enqueueJob(job) {
  const saved = await store.enqueue(job);
  notify();
  if (navigator.onLine) syncNow();
  return saved;
}

export async function retryJob(id) {
  await store.updateJob(id, { status: "pending", attempts: 0, retryExhausted: false, nextRetryAt: null });
  notify();
  return syncNow({ force: true });
}

export async function discardJob(id) {
  await store.removeJob(id);
  notify();
}

export async function clearLocalData() {
  const jobs = await listJobsSafe();
  if (jobs.some(function (job) { return job.type === "locked"; })) {
    throw localError("off.err.ownerChanged");
  }
  await store.clearAll();
  notify();
}

export async function listJobsSafe() {
  if (!store.isAvailable() || !store.currentUserId()) return [];
  const role = store.currentUserRole();
  const jobs = await store.listJobs();
  return jobs.map(function (job) {
    if (!["HEALTH_WORKER", "MEDICAL_OFFICER"].includes(role) || (job.creatorRole && job.creatorRole !== role)) {
      return { id: job.id, type: "locked", status: "conflict", createdAt: job.createdAt,
        lastError: { i18nKey: "off.err.ownerChanged" } };
    }
    return job;
  }).sort(byCreated);
}

// Offline-registered patients that have not reached the server yet (shown in patient lists and search)
export async function pendingPatients() {
  const jobs = await listJobsSafe();
  return jobs.filter(function (j) { return j.type === "patient" && j.status !== "synced"; }).map(function (j) {
    return Object.assign({}, j.data, { id: null, client_uuid: j.client_uuid, _offline: true, _jobStatus: j.status });
  });
}
