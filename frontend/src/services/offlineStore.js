// Encrypted on-device storage for offline work: IndexedDB database "aarogya-offline" with the stores
// outbox (sync jobs), drafts (screening wizard drafts and their photos), patientsCache and keys.
//
// Every record (JSON and photo bytes) is encrypted with AES-GCM 256. The key is a non-extractable CryptoKey created by
// crypto.subtle, one per logged-in user, kept in the "keys" store. Only the record id and owner are stored in clear.
// The clear owner is a staff-namespaced account id. This protects against accidental cross-account access and numeric
// id overlap between staff and patient tables. LIMITATION: the key lives in the same browser profile as the data. This protects against casual access to the
// browser's files (e.g. someone copying or reading the IndexedDB folder), NOT against a compromised or unlocked device,
// malware, or anyone who can run code in this browser profile. Without crypto.subtle + IndexedDB (e.g. plain http on a
// LAN IP address) nothing is stored: there is deliberately no plaintext fallback.
const DB_NAME = "aarogya-offline";
const DB_VERSION = 1;
const STORES = ["outbox", "drafts", "patientsCache", "keys"];
const CACHE_FIELDS = ["id", "patient_code", "full_name", "age", "gender", "mobile", "village", "habitation", "mandal", "phc", "is_active"];

function storageError(i18nKey, cause) {
  const e = new Error(i18nKey === "off.err.unsupported" ? "Offline storage needs HTTPS or localhost" : "Offline storage error");
  e.i18nKey = i18nKey;
  if (cause) e.cause = cause;
  return e;
}

export function isAvailable() {
  return typeof window !== "undefined" && window.isSecureContext !== false && !!window.indexedDB &&
    !!(window.crypto && window.crypto.subtle);
}

function currentActor() {
  try {
    const user = JSON.parse(localStorage.getItem("ad_user") || "null");
    const claims = readTokenClaims(localStorage.getItem("ad_token"));
    if (!user || !user.id || !claims || !claims.id || !claims.role || claims.purpose ||
        String(claims.id) !== String(user.id) || claims.role !== user.role) return null;
    return { id: String(claims.id), role: claims.role };
  } catch (e) { return null; }
}

export function readTokenClaims(token) {
  try {
    const tokenParts = String(token || "").split(".");
    if (tokenParts.length !== 3) return null;
    let encoded = tokenParts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (encoded.length % 4) encoded += "=";
    const bytes = Uint8Array.from(window.atob(encoded), function (c) { return c.charCodeAt(0); });
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= Date.now() / 1000) return null;
    return claims;
  } catch (e) { return null; }
}

export function tokenExpiryMs(token) {
  const claims = readTokenClaims(token);
  return claims ? Number(claims.exp) * 1000 : null;
}

export function currentUserId() {
  const actor = currentActor();
  return actor && ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR", "DISTRICT_ADMIN"].includes(actor.role)
    ? "STAFF:" + actor.id : null;
}

export function currentUserRole() {
  const actor = currentActor();
  return actor && ["HEALTH_WORKER", "MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR", "DISTRICT_ADMIN"].includes(actor.role) ? actor.role : null;
}

// UUID v4 (crypto.randomUUID only exists in secure contexts)
export function newUuid() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
  const b = window.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b).map(function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

// ---------- IndexedDB helpers ----------
let dbPromise = null;
function openDb() {
  if (!isAvailable()) return Promise.reject(storageError("off.err.unsupported"));
  if (!dbPromise) {
    dbPromise = new Promise(function (resolve, reject) {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        const db = req.result;
        STORES.forEach(function (s) { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: "id" }); });
      };
      req.onsuccess = function () {
        const db = req.result;
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { dbPromise = null; reject(storageError("off.err.storage", req.error)); };
    });
  }
  return dbPromise;
}

// fn(store) issues requests; resolves with the result of the request it returns, after the transaction commits
function run(storeName, mode, fn) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(storeName, mode);
      let result;
      const req = fn(tx.objectStore(storeName));
      if (req) req.onsuccess = function () { result = req.result; };
      tx.oncomplete = function () { resolve(result); };
      tx.onerror = function () { reject(storageError("off.err.storage", tx.error)); };
      tx.onabort = function () { reject(storageError("off.err.storage", tx.error)); };
    });
  });
}

// ---------- Keys ----------
const keyCache = {};
const keyPending = {};
function requireUser() {
  const uid = currentUserId();
  if (!uid) throw storageError("off.err.noUser");
  return uid;
}

async function loadOrCreateKey(uid, create) {
  const id = "user:" + uid;
  const rec = await run("keys", "readonly", function (s) { return s.get(id); });
  if (rec && rec.key) return rec.key;
  const actor = currentActor();
  if (actor) {
    const legacy = await run("keys", "readonly", function (s) { return s.get("user:" + actor.id); });
    if (legacy && legacy.key) {
      if (!create) return legacy.key;
      try {
        await run("keys", "readwrite", function (s) { return s.add({ id: id, key: legacy.key, created_at: Date.now() }); });
        return legacy.key;
      } catch (e) {
        const again = await run("keys", "readonly", function (s) { return s.get(id); });
        if (again && again.key) return again.key;
        throw e;
      }
    }
  }
  if (!create) return null;
  const key = await window.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  try {
    // add() (not put) so a key created at the same moment in another tab is never overwritten
    await run("keys", "readwrite", function (s) { return s.add({ id: id, key: key, created_at: Date.now() }); });
    return key;
  } catch (e) {
    const again = await run("keys", "readonly", function (s) { return s.get(id); });
    if (again && again.key) return again.key;
    throw e;
  }
}

async function getKey(uid, create) {
  if (keyCache[uid]) return keyCache[uid];
  if (!keyPending[uid]) {
    keyPending[uid] = loadOrCreateKey(uid, create).finally(function () { delete keyPending[uid]; });
  }
  const key = await keyPending[uid];
  if (key) keyCache[uid] = key;
  else if (create) return getKey(uid, true);
  return key;
}

// ---------- Encryption ----------
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The record id and store name are bound to the ciphertext, so encrypted records cannot be swapped between ids
function aad(storeName, id) { return encoder.encode(storeName + ":" + id); }

async function seal(value, key, storeName, id) {
  const blobs = [];
  const json = JSON.stringify(value, function (k, v) {
    if (typeof Blob !== "undefined" && v instanceof Blob) { blobs.push(v); return { __blob: blobs.length - 1 }; }
    return v;
  });
  const params = function () { return { name: "AES-GCM", iv: window.crypto.getRandomValues(new Uint8Array(12)), additionalData: aad(storeName, id) }; };
  const p = params();
  const data = await window.crypto.subtle.encrypt(p, key, encoder.encode(json));
  const sealedBlobs = [];
  for (const b of blobs) {
    const bp = params();
    sealedBlobs.push({ iv: bp.iv, type: b.type, data: await window.crypto.subtle.encrypt(bp, key, await b.arrayBuffer()) });
  }
  return { iv: p.iv, data: data, blobs: sealedBlobs };
}

async function unseal(rec, key, storeName) {
  const ad = aad(storeName, rec.id);
  const plain = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv, additionalData: ad }, key, rec.data);
  const blobs = [];
  for (const b of rec.blobs || []) {
    const bytes = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv: b.iv, additionalData: ad }, key, b.data);
    blobs.push(new Blob([bytes], { type: b.type }));
  }
  return JSON.parse(decoder.decode(plain), function (k, v) {
    if (v && typeof v === "object" && typeof v.__blob === "number" && Object.keys(v).length === 1) return blobs[v.__blob];
    return v;
  });
}

async function sealRecord(storeName, id, value) {
  const uid = requireUser();
  const key = await getKey(uid, true);
  return Object.assign({ id: id, owner: uid }, await seal(value, key, storeName, id));
}

async function putRecord(storeName, id, value) {
  const rec = await sealRecord(storeName, id, value);
  await run(storeName, "readwrite", function (s) { return s.put(rec); });
}

async function getRecord(storeName, id) {
  const uid = requireUser();
  const actor = currentActor();
  const key = await getKey(uid, false);
  if (!key) return null;
  const rec = await run(storeName, "readonly", function (s) { return s.get(id); });
  if (!rec || (rec.owner !== uid && (!actor || rec.owner !== actor.id))) return null;
  const value = await unseal(rec, key, storeName);
  if (rec.owner !== uid) await putRecord(storeName, id, value);
  return value;
}

// Keep unreadable outbox entries visible as conflicts without blocking other queued records.
async function allRecords(storeName, idFilter) {
  const uid = requireUser();
  const actor = currentActor();
  const key = await getKey(uid, false);
  if (!key) return [];
  const recs = await run(storeName, "readonly", function (s) { return s.getAll(); });
  const out = [];
  for (const rec of recs || []) {
    if ((rec.owner !== uid && (!actor || rec.owner !== actor.id)) || (idFilter && !idFilter(rec.id))) continue;
    try {
      const value = await unseal(rec, key, storeName);
      if (rec.owner !== uid) await putRecord(storeName, rec.id, value);
      out.push(value);
    }
    catch (e) {
      if (storeName !== "outbox") throw storageError("off.err.corruptRecord", e);
      out.push({ id: rec.id, type: "corrupt", status: "conflict", lastError: { i18nKey: "off.err.corruptRecord" } });
    }
  }
  return out;
}

// ---------- Drafts (screening wizard) ----------
// Photos are stored as separate records "<draftId>/<photoId>" so the draft itself can be autosaved cheaply.
export function saveDraft(draft) {
  return putRecord("drafts", draft.id, Object.assign({}, draft, { updatedAt: Date.now() }));
}
export function loadDraft(id) { return getRecord("drafts", id); }
export async function listDrafts() {
  const list = await allRecords("drafts", function (id) { return id.indexOf("/") === -1; });
  return list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
}
export function deleteDraft(id) {
  return run("drafts", "readwrite", function (s) {
    s.delete(window.IDBKeyRange.bound(id + "/", id + "/\uffff"));
    return s.delete(id);
  });
}
export function saveDraftPhoto(draftId, photoId, blob) { return putRecord("drafts", draftId + "/" + photoId, { blob: blob }); }
export async function loadDraftPhoto(draftId, photoId) {
  const rec = await getRecord("drafts", draftId + "/" + photoId);
  return rec ? rec.blob : null;
}
export function deleteDraftPhoto(draftId, photoId) {
  return run("drafts", "readwrite", function (s) { return s.delete(draftId + "/" + photoId); });
}

// ---------- Outbox (sync jobs) ----------
export async function enqueue(job) {
  const uid = requireUser();
  const role = currentUserRole();
  if (!["HEALTH_WORKER", "MEDICAL_OFFICER"].includes(role)) throw storageError("off.err.roleNotAllowed");
  if (!job || !["patient", "screening"].includes(job.type) || !job.client_uuid) throw storageError("off.err.invalidJob");
  const now = Date.now();
  const full = Object.assign({ status: "pending", attempts: 0, lastError: null, nextRetryAt: null, progress: {}, result: null },
    job, { creatorId: uid, creatorRole: role, id: job.id || newUuid(), createdAt: now, updatedAt: now });
  await putRecord("outbox", full.id, full);
  return full;
}
export function listJobs() { return allRecords("outbox"); }
export function getJob(id) { return getRecord("outbox", id); }
export async function updateJob(id, patch) {
  const job = await getRecord("outbox", id);
  if (!job) return null;
  const next = Object.assign({}, job, patch, { updatedAt: Date.now() });
  await putRecord("outbox", id, next);
  return next;
}
export function removeJob(id) { return run("outbox", "readwrite", function (s) { return s.delete(id); }); }

// ---------- Patients cache (for offline search) ----------
export async function cachePatients(list) {
  if (!isAvailable() || !currentUserId() || !Array.isArray(list)) return;
  const uid = currentUserId();
  const recs = [];
  for (const p of list) {
    if (!p || !p.id) continue;
    const slim = {};
    CACHE_FIELDS.forEach(function (f) { if (p[f] !== undefined) slim[f] = p[f]; });
    slim.cachedAt = Date.now();
    recs.push(await sealRecord("patientsCache", uid + ":" + p.id, slim));
  }
  if (!recs.length) return;
  await run("patientsCache", "readwrite", function (s) { recs.forEach(function (r) { s.put(r); }); return null; });
}

export async function searchCachedPatients(q) {
  const text = String(q || "").trim().toLowerCase();
  const all = await allRecords("patientsCache");
  return all
    .filter(function (p) {
      if (p.is_active === false) return false;
      if (!text) return true;
      return [p.full_name, p.patient_code, p.mobile, p.village].some(function (v) { return v && String(v).toLowerCase().includes(text); });
    })
    .sort(function (a, b) { return String(a.full_name).localeCompare(String(b.full_name)); })
    .slice(0, 50);
}

// Deletes every offline record and key on this device (all users)
export async function clearAll() {
  for (const s of STORES) await run(s, "readwrite", function (st) { return st.clear(); });
  Object.keys(keyCache).forEach(function (k) { delete keyCache[k]; });
}
