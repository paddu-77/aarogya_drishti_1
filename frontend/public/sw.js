/* Aarogya Drishti service worker: caches the app shell so the Health Worker app opens without a network.
   API calls (a different origin, :5001) and every non-GET request are never cached.
   Bump VERSION whenever this file's caching rules change; old caches are deleted on activate. */
const VERSION = "v3";
const SHELL_CACHE = "aarogya-shell-" + VERSION;
const ASSET_CACHE = "aarogya-assets-" + VERSION;
const FONT_CACHE = "aarogya-fonts-v1";
const MAX_ASSETS = 80;
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png", "/icons/apple-touch-icon.png"];

// The build manifest includes lazy route chunks as well as assets referenced directly by index.html.
async function precacheBuiltAssets() {
  const res = await fetch("/offline-precache-manifest.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Offline asset manifest could not be loaded");
  const manifest = await res.json();
  const assets = Array.isArray(manifest.assets) ? manifest.assets : [];
  if (assets.length) await (await caches.open(ASSET_CACHE)).addAll(assets);
}

self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(function (cache) { return cache.addAll(SHELL); })
      .then(precacheBuiltAssets)
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) {
          return k !== SHELL_CACHE && k !== ASSET_CACHE && k !== FONT_CACHE;
        }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

async function trimAssets() {
  const cache = await caches.open(ASSET_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ASSETS; i++) await cache.delete(keys[i]);
}

// Navigations: network first (fresh index.html), cached shell when offline
async function handleNavigation(request) {
  try {
    const res = await fetch(request);
    if (res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
      const copy = res.clone();
      caches.open(SHELL_CACHE).then(function (cache) { cache.put("/index.html", copy); });
    }
    return res;
  } catch (e) {
    const cached = (await caches.match("/index.html")) || (await caches.match("/"));
    return cached || Response.error();
  }
}

// Hashed build assets never change, so the cached copy is always correct
async function handleAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    const copy = res.clone();
    cache.put(request, copy).then(trimAssets);
  }
  return res;
}

async function handleFont(request) {
  const cache = await caches.open(FONT_CACHE);
  const cached = await cache.match(request);
  if (cached && new URL(request.url).hostname === "fonts.gstatic.com") return cached;
  try {
    const response = await fetch(request);
    if (response.ok || response.type === "opaque") {
      cache.put(request, response.clone()).catch(function () {});
    }
    return response;
  } catch (e) {
    return cached || Response.error();
  }
}

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
      event.respondWith(handleFont(request));
    }
    return;
  }
  if (url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") { event.respondWith(handleNavigation(request)); return; }
  if (url.pathname.startsWith("/assets/")) { event.respondWith(handleAsset(request)); return; }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(request).then(function (cached) { return cached || fetch(request); }));
  }
});
