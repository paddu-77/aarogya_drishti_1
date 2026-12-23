# Testing the PWA on a real Android phone

> **Status: NOT EXECUTED.** This procedure was written without access to a physical device. Nobody has run it yet,
> so the results table below is empty. Fill it in when you run the test.

## Why the setup matters

Service workers (offline mode, install) and camera access (`getUserMedia`) work only in a **secure context**:
HTTPS, or `http://localhost` / `127.0.0.1`. Opening `http://192.168.x.x:3000` from the phone loads the app, but offline
mode, install and camera capture will **not** work. Use option A or B below.

## Option A: USB + adb reverse (dev servers on the laptop)

1. Phone: Settings > About phone > tap Build number 7 times; Developer options > enable USB debugging. Connect via USB, accept the prompt.
2. Laptop (Android platform-tools installed):
   ```powershell
   adb devices                      # phone listed as "device"
   adb reverse tcp:3000 tcp:3000
   adb reverse tcp:5001 tcp:5001
   ```
3. Start the backend (`cd backend; npm start`) and frontend (`cd frontend; npm start`). `VITE_API_URL=http://localhost:5001/api`.
4. On the phone, open Chrome at `http://localhost:3000`. On the phone, `localhost` reaches the laptop through adb.
5. Debug from the laptop: Chrome `chrome://inspect/#devices` > inspect the tab (console, Application > Service workers, Network offline toggle).

The dev server (`vite`) may not register the production service worker the same way as a build. For the offline test, prefer
`cd frontend; npm run build; npx vite preview --port 3000` (still via `adb reverse`).

## Option B: HTTPS deployment

Deploy with docker compose (docs/DEPLOYMENT.md) and open `https://<DOMAIN>` in Chrome on the phone (Wi-Fi or mobile data).
This is closest to real use.

## Option C: LAN only (limited)

`cd frontend; npx vite --host --port 3000`, with `VITE_API_URL=http://<laptop-LAN-IP>:5001/api` and `FRONTEND_URL` in
`backend/.env` set to `http://<laptop-LAN-IP>:3000` for CORS. Allow ports 3000/5001 in Windows Firewall. Good for layout checks only:
no service worker, no install, no camera.

## Install

Chrome menu (three dots) > **Install app** (or **Add to Home screen**). Confirm the icon appears and the app opens in its own
window without the browser address bar.

## Test cases

### 1. Offline registration and sync
1. Online, log in as `worker@aarogya.demo` / `Demo@123`.
2. Open a few screens so the app shell is cached (Application > Service workers in chrome://inspect should show "activated").
3. Turn on **airplane mode**.
4. Register a new patient (note the name, e.g. `Offline Test 01`).
5. Start a screening for that patient and save it as a draft.
6. Open **Sync centre**: both items show **Pending**.
7. Close and reopen the app while still offline: items are still Pending (stored on the device).
8. Turn airplane mode off.
9. Sync centre: items change to **Synced** (automatically or after tapping sync).
10. Online, search patients: `Offline Test 01` appears **once**; the screening appears **once**. Tap sync again and recheck: still no duplicates.

### 2. Camera capture
1. Open a screening > add image > choose the camera option.
2. Chrome asks for camera permission: allow.
3. Take a photo of a test object (no real patient images). Preview appears; upload succeeds; image is visible in the screening.
4. Deny the permission once (site settings) and confirm the app shows a clear message instead of failing silently.

### 3. Update / cache
1. Deploy or rebuild a new frontend version.
2. Reopen the installed app: the new version loads after a reload (sw.js and index.html are `no-cache`).

## Results (fill in)

| # | Test | Device / Android / Chrome version | Option (A/B/C) | Result (PASS/FAIL) | Notes | Tester / date |
|---|------|------------------------------------|----------------|--------------------|-------|---------------|
| 1 | Install app from Chrome menu | | | | | |
| 2 | Login online (worker@aarogya.demo) | | | | | |
| 3 | Offline: register patient | | | | | |
| 4 | Offline: screening draft | | | | | |
| 5 | Sync centre shows Pending | | | | | |
| 6 | Pending survives app restart offline | | | | | |
| 7 | Back online: Synced | | | | | |
| 8 | No duplicate patient/screening | | | | | |
| 9 | Camera capture + upload | | | | | |
| 10 | Camera permission denied message | | | | | |
| 11 | New version picked up after deploy | | | | | |
