// Service worker registration (production builds only) and the "Install app" prompt.
let installEvent = null;
let serviceWorkerReady = false;
let waitingWorker = null;
const listeners = new Set();
const updateListeners = new Set();

function notify() { listeners.forEach(function (fn) { fn(); }); }
function notifyUpdate() { updateListeners.forEach(function (fn) { fn(); }); }

function watchRegistration(registration) {
  if (registration.waiting) {
    waitingWorker = registration.waiting;
    notifyUpdate();
  }
  registration.addEventListener("updatefound", function () {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener("statechange", function () {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        waitingWorker = worker;
        notifyUpdate();
      }
    });
  });
}

export function registerServiceWorker() {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installEvent = e;
    notify();
  });
  window.addEventListener("appinstalled", function () { installEvent = null; notify(); });
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  function register() {
    navigator.serviceWorker.register("/sw.js", { scope: "/" })
      .then(function (registration) {
        watchRegistration(registration);
        return navigator.serviceWorker.ready;
      })
      .then(function (registration) {
        serviceWorkerReady = !!registration.active;
        notify();
        if (!navigator.serviceWorker.controller) {
          navigator.serviceWorker.addEventListener("controllerchange", function () {
            serviceWorkerReady = true;
            notify();
          }, { once: true });
        }
      })
      .catch(function (err) { console.warn("Service worker registration failed", err); });
  }
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

export function canInstall() { return !!installEvent; }
export function isServiceWorkerReady() { return serviceWorkerReady; }
export function hasWaitingUpdate() { return { waiting: !!waitingWorker }; }

export function applyUpdate() {
  if (!waitingWorker) {
    window.location.reload();
    return;
  }
  waitingWorker.postMessage({ type: "SKIP_WAITING" });
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    window.location.reload();
  }, { once: true });
}

export function isInstalled() {
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
}

export async function promptInstall() {
  if (!installEvent) return "unavailable";
  const e = installEvent;
  installEvent = null;
  e.prompt();
  const choice = await e.userChoice;
  notify();
  return choice && choice.outcome ? choice.outcome : "dismissed";
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return function () { listeners.delete(fn); };
}

export function onUpdateChange(fn) {
  updateListeners.add(fn);
  return function () { updateListeners.delete(fn); };
}
