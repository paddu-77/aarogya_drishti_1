# Offline User Guide

## Prepare before going offline

1. Open the production HTTPS address in the supported browser and sign in as an authorized Health Worker or Medical Officer while connected.
2. Visit the patient list and search for patients likely to be screened so their permitted demographic fields are cached on this account/device.
3. Open the screening wizard once and wait for the Offline & Sync page to report that the offline app shell and route assets are cached.
4. Keep the device protected with a screen lock. Do not share the signed-in browser profile.

Offline use requires HTTPS or localhost, IndexedDB, and Web Crypto. The development Vite server does not register the production service worker; validate PWA behavior using a production build.

## Register a patient and complete a screening offline

1. Open **Patients → Add Patient** or **New Screening → Add Patient**. Enter the synthetic/real patient details according to local policy and save. The UI shows **Saved Locally · Pending Sync**.
2. In **New Screening**, select the locally cached or newly registered patient. If the device loses network, the wizard switches to Offline Mode and saves drafts encrypted on this device.
3. Record consent, habits, symptoms, and the screening form. Photography consent is required before capturing a photo.
4. Capture/select a supported JPG or PNG photograph within the configured size and quality limits. Review the preview and image view before continuing.
5. Continue to the summary. AI is marked **Pending AI Analysis**; no offline AI result is generated.
6. Select **Save for sync**. The registration/screening and its Blob photos are stored in the encrypted outbox. The Sync Centre shows pending counts and per-record status.
7. Drafts are available to resume after closing/reopening on the same account/device while the session remains valid.

## Synchronize after connectivity returns

- The application checks actual backend/database readiness, not just the browser’s online icon.
- With a valid session, the queue uploads the patient first, then consent and screening details, photos, analysis (if enabled and available), and screening submission.
- The application displays **Syncing** during work and **Synced** only after API acknowledgements. A photo remains on-device until its upload succeeds.
- Failed or conflict records include a reason in **Offline & Sync**. Use **Retry** after correcting the cause or restoring the service. Conflicts require review; do not clear local data to make a sync appear successful.

## Sign-out and shared devices

- Sign out clears local authentication immediately and attempts server-side token revocation.
- Unsynced records are retained encrypted so they are not lost. They are scoped to the account that created them and are not shown to a different account. Sign back in as the same authorized account to continue sync.
- Use **Delete all local data** only when the records are no longer needed or have been safely synchronized. The screen warns before deleting unsynced data.
- Offline use does not allow new offline login, password/OTP changes, appointments, SMS, live video, or AI analysis.
