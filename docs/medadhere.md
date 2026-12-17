# MedAdhere — medication plans, schedules, reminders, and adherence

MedAdhere is the authenticated patient medication module at `/patient/medications`. It stores medication plans, exact dose times, dose events, reminder preferences, Web Push subscriptions, and in-app reminder notifications in MongoDB. The Guest Workspace medication preview at `/patient/guest/medications` remains synthetic and does not read or write these collections.

Dose entries are patient self-reports. MedAdhere does not verify that a medicine was taken and does not give dosing advice.

## Architecture

| Layer | File | Responsibility |
|---|---|---|
| Domain | `lib/medadhere.ts` | Zod schemas, exact `HH:MM` and weekday validation, inclusive date windows, time-zone conversion, occurrence generation, plan and dose display status, snooze rules, adherence aggregation, PRN rules, prescription eligibility |
| Service | `lib/medadhere-service.ts` | Ownership-filtered MongoDB reads and writes, optimistic plan versioning, idempotent creation, dose event generation, history, adherence, prescription import, reminder preferences, push subscriptions, notifications |
| API | `lib/medadhere-api.ts` | Patient-only request handling, input validation, rate limits, audit events, `Idempotency-Key` handling |
| Routing | `app/api/[...path]/route.ts` | Origin check, session lookup, `Cache-Control: no-store`, dispatch of `/api/medadhere/*` |
| Reminders | `lib/medadhere-reminders.ts`, `scripts/worker.ts` | Worker loop every 30 seconds that creates in-app notifications and sends Web Push |
| Web Push | `lib/web-push.ts`, `public/medadhere-sw.js` | VAPID signing, RFC 8291 payload encryption, push-service allowlist, service worker notification display |
| UI | `components/medications/*` | API-backed dashboard, plan form, schedule, prescription review, reminders, adherence |
| Offline | `lib/medadhere-offline.ts`, `public/medadhere-sw.js` | IndexedDB schedule cache and idempotent operation queue for reconnection synchronization |

Only accounts with the `PATIENT` role can use MedAdhere, and only for their own data. Doctors, pharmacies, and administrators receive `403`. Existing record-sharing grants do not grant medication access.

## Database collections

| Collection | Purpose | Indexes |
|---|---|---|
| `medication_plans` | Plans with embedded medicines, status, version, source prescription reference | `{patientId, status, updatedAt}`, unique partial `{patientId, requestId}`, `{status, patientId}` |
| `medication_dose_events` | One document per scheduled or PRN dose | unique `{key}` (patient, plan, medicine, date, time), unique partial `{patientId, requestId}`, `{patientId, scheduledDate, scheduledAt}`, `{patientId, status, scheduledAt}`, `{planId, status, scheduledAt}` |
| `medication_reminder_preferences` | Per-patient channel and timing preferences | unique `{patientId}` |
| `medication_push_subscriptions` | Per-device Web Push endpoints (max 10 per patient), last push-service acceptance time | unique `{endpointHash}`, `{patientId, createdAt}` |
| `medication_notifications` | In-app dose reminders and per-channel push acceptance/failure status | unique `{key}`, `{patientId, createdAt}` |

Indexes are created by `ensureSchema()` in `lib/db.ts`.

## API endpoints

All routes require a patient session. Non-GET routes require the application origin.

| Method and path | Purpose |
|---|---|
| `GET /api/medadhere/overview` | Dashboard statistics |
| `GET /api/medadhere/schedule?date=YYYY-MM-DD` | Doses for a day (up to 31 days ahead) and PRN medicines |
| `GET /api/medadhere/plans` | Plans with display status |
| `POST /api/medadhere/plans` | Create a plan (`Idempotency-Key` supported) |
| `PUT /api/medadhere/plans/:id` | Update a plan (`version` required) |
| `POST /api/medadhere/plans/:id/status` | `pause`, `resume`, `complete`, `cancel` |
| `POST /api/medadhere/doses/:id/status` | `TAKEN`, `SKIPPED`, or `PENDING` (clear) |
| `POST /api/medadhere/doses/:id/snooze` | Snooze 10, 30, or 60 minutes |
| `POST /api/medadhere/prn` | Record an as-needed dose (`Idempotency-Key` supported) |
| `GET /api/medadhere/history?days=` | Dose history |
| `GET /api/medadhere/adherence?days=7\|30` | Daily and per-medicine adherence |
| `GET /api/medadhere/prescriptions` | Eligible confirmed prescriptions |
| `GET`/`PUT /api/medadhere/reminders` | Reminder settings and channel availability |
| `POST`/`DELETE /api/medadhere/push-subscriptions` | Register or remove this device for Web Push |
| `GET /api/medadhere/notifications` | Recent in-app reminders |
| `POST /api/medadhere/notifications/read` | Mark reminders read |

## Plan lifecycle

- Statuses: `ACTIVE`, `PAUSED`, `COMPLETED`, `CANCELLED`. A plan whose start date is in the future is shown as scheduled.
- `pause` and `resume` move between `ACTIVE` and `PAUSED`. `complete` and `cancel` are final.
- Start and end dates are inclusive. Medicine-specific dates and a duration in days narrow the plan window.
- Editing a schedule removes future unrecorded dose events and regenerates them. Recorded doses are never changed by plan edits.
- Plans created from a prescription copy the source document ID, medicine index, page, source text, and verification state. Only `COMPLETED` documents with patient-confirmed or clinician verification and at least one confirmed medicine are eligible.

## Dose lifecycle

- Dose events are generated on demand for the requested day in the plan time zone, using unordered upserts on a unique key, so concurrent requests do not duplicate doses.
- Stored statuses: `PENDING`, `TAKEN`, `SKIPPED`. Displayed statuses add upcoming, due, snoozed, and missed (unrecorded 120 minutes after the scheduled time).
- Future dates cannot be recorded. Corrections are kept in a `corrections` array and audited.
- Snoozing is allowed for unrecorded doses that are not missed, up to 3 times.
- Adherence is `taken / (taken + skipped + missed)` for scheduled doses. Unrecorded doses that are not yet missed are excluded. PRN doses are excluded from adherence.
  Cancelled and completed plans exclude dose occurrences scheduled after the terminal status timestamp. Future and PRN doses are excluded, and historical records are retained.

## Offline behavior

- Authorized schedule responses are cached locally in IndexedDB for offline viewing.
- Taken, skipped, cleared, snoozed, and notification-read operations can be queued with a UUID operation ID.
- The UI and service worker synchronize queued operations using `Idempotency-Key` when connectivity returns.
- MongoDB stores the operation ID on dose events, making retried writes idempotent.
- Offline PWA alarms are not exact OS alarms. A PWA cannot guarantee closed-browser delivery or reboot recovery.

## Native application status

- Android and iOS native alarm projects are not present in this repository, and Android/iOS SDK and device infrastructure are not available in this environment.
- Native exact alarms, reboot rescheduling, notification-channel testing, and physical iPhone/Android delivery remain BLOCKED.
- Production should use a Capacitor native shell only after a native project, signing configuration, Android exact-alarm/reboot implementation, iOS notification implementation, and physical-device test evidence are added.

## Reminder architecture

`npm run dev:all` starts the web application and the existing processing worker. In production, run `npm run worker` as a persistent process alongside the web service. The worker checks reminders every 30 seconds and generates dose events only for yesterday through tomorrow in the patient's time zone.

For each eligible dose it creates one notification record using a unique dose-and-attempt key. Web Push deliveries are stored as a MongoDB outbox on that record. Atomic leases allow another worker run to recover a delivery after a process restart; concurrent workers cannot claim the same active lease. Failed deliveries retry after 1, 5, and 15 minutes. HTTP 404/410 endpoints are removed. A patient's disabled push preference cancels queued retries. If the worker was offline for over 120 minutes after a dose became due, the stale reminder is discarded rather than delivered late.

The UI shows the reminder service as unavailable when no worker heartbeat has been seen recently. The worker runs an initial reminder sweep at startup and then checks every 30 seconds; heartbeat data distinguishes worker liveness from its most recent reminder check/error. A push-service HTTP success is recorded as **accepted by push service**, not delivered to the phone. The per-device timestamp has the same limited meaning.

| Channel | Status |
|---|---|
| In-app | Implemented; requires the worker |
| Web Push | Implemented; requires a separately deployed persistent worker, matching VAPID keys, HTTPS (or `localhost`), and browser/OS permission |
| Email | Not implemented; no email provider is configured |
| SMS | Not implemented; no SMS provider is configured |

## Web Push configuration

Create `.env.local` from `.env.example`, then generate a matching key pair locally:

```powershell
npm run push:vapid
```

The command writes keys to the ignored `.env.local` file without printing them and does not replace an existing pair. Set `WEB_PUSH_SUBJECT` to an operational `mailto:` contact or HTTPS URL before enabling push. Keep the private key only on the server and worker; never use a `NEXT_PUBLIC_` variable for it.

| Variable | Description |
|---|---|
| `WEB_PUSH_VAPID_PUBLIC_KEY` | Base64url public key, sent to browsers |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | Base64url private key, server and worker only |
| `WEB_PUSH_SUBJECT` | `mailto:` or `https:` contact for push services |

The web server and worker must use the same values. Without all three values, Web Push is reported as not configured and in-app reminders still work. Production requires HTTPS, a stable public origin, a persistent worker, and the same VAPID configuration on both processes. The notification provider protocol itself does not require a paid intermediary; hosting, domain, and database infrastructure may still have costs.

## Installation and permissions

Push permission is requested only after the patient selects **Turn on push for this device** in Reminder settings. The browser needs a secure context (`https://` in production; `http://localhost` is allowed for local development), the service worker, and notification permission. Android Chrome can receive Web Push from a normal browser tab; installing the PWA is optional, though browser/site notification permission and Android lock-screen notification settings must allow it.

- Android: allow notifications for ShebaMed in Chrome and allow Chrome notifications in Android system settings, then enable push in Reminder settings. PWA installation is optional. Verify Android lock-screen notification visibility separately; the OS may hide or silence notifications. Sound and vibration are requested where supported but remain subject to browser, channel, Do Not Disturb, battery, and OS settings.
- Windows and supported desktop browsers: use the browser's install control where available and allow notifications for the ShebaMed origin.
- iPhone and iPad: on iOS/iPadOS 16.4 or later, open ShebaMed in Safari, use **Share → Add to Home Screen**, launch the installed web app, then allow notifications and enable push in Reminder settings. Push is not offered from an ordinary Safari tab. Other embedded browsers/environments are reported unsupported. Web Push does not provide native exact-alarm behavior.

System notification behavior, action buttons, background delivery, lock-screen visibility, and delivery after closing a browser are controlled by each browser and operating system. Verify them on the target device. A `201` from a push service means only that the service accepted the request; it does not prove the phone displayed the notification. The test push sends directly to the currently selected subscription, returns provider acceptance/failure information, and creates neither a dose nor a medication-feed record. The notification center is the in-app record channel, not proof of OS delivery.

Vercel hosts the web/API application but does not run the required persistent worker. Run `npm run worker` on a separate supervised Node host with the same production MongoDB configuration and VAPID key pair. The repository includes a systemd unit and setup/monitoring instructions in [deployment.md](./deployment.md). The worker is not deployed or running merely because that unit exists. If its heartbeat is offline, reminders will not be generated or dispatched even when in-app history contains earlier reminders.

### Real-device verification (required before production sign-off)

Use an HTTPS deployment with the persistent worker and test account/device. First send the explicit test notification and verify the actual OS notification—not only the API response or database. Then schedule a synthetic reminder at a near-future time and repeat each case:

1. Android Chrome with the ShebaMed tab visible, then with another application in the foreground.
2. Install ShebaMed from Chrome, open the installed PWA, and repeat with the PWA backgrounded.
3. Lock the screen before the scheduled reminder; inspect the lock screen and notification shade.
4. Close the browser/PWA and test whether the Android/browser version receives background Web Push. Record browser/Android versions and battery-optimization settings.
5. Repeat over Wi-Fi and mobile data, then reboot the phone and repeat after it reconnects.
6. Tap Open and Snooze actions; verify snooze changes the server dose schedule and does not create duplicates.

Record timestamps, permission settings, worker heartbeat/logs, push-service result, and a screenshot or video of each actual OS notification. If no physical Android/iOS device is available, this verification is **BLOCKED**; provider acceptance is not a substitute.

### Offline synchronization and native alarm boundary

IndexedDB is only an offline data/operation queue. Web Push is a server-to-push-service notification channel. Neither is a native exact alarm. Do not use page timers or service-worker intervals for guaranteed medication alarms, and do not promise exact delivery when a browser is closed, Android suspends it, the phone is offline, or the device reboots.

For future exact Android alarms, add a signed native Android application (for example, a Capacitor shell), request the appropriate exact-alarm access under current Play policy, schedule alarms using Android AlarmManager/notification channels, persist schedule state, and reschedule after `BOOT_COMPLETED` and time/time-zone changes. Add migration, permission-revocation, battery-optimization, and reboot tests on physical devices. No native exact-alarm implementation is present today.

## Testing

```bash
npm run typecheck
npm run lint
TEST_MONGODB_URI="mongodb://127.0.0.1:27027/?replicaSet=rsmed" npm test
npm run build
```

`tests/medadhere.test.ts` covers domain logic. `tests/medadhere.integration.test.ts` uses a disposable replica-set database.

The MedAdhere browser tests (`tests/e2e/medadhere.spec.ts`) need a running app connected to a disposable database, and direct access to that database to seed a confirmed prescription:

```bash
MONGODB_URI="mongodb://127.0.0.1:27027/?replicaSet=rsmed" MONGODB_DB_NAME=shebamed_e2e npm run start
E2E_MONGODB_URI="mongodb://127.0.0.1:27027/?replicaSet=rsmed" E2E_MONGODB_DB_NAME=shebamed_e2e npm run test:e2e
```

Use only a disposable local database for these commands. The server origin must match `NEXT_PUBLIC_APP_URL` used at build time. The journey test schedules doses late in the day in `Asia/Dhaka` and skips after 23:00 there. Automated tests cover signing, encryption, subscriptions, duplicate prevention, scheduling, and integration delivery handling; real OS delivery still needs a permitted browser/device test.

## Limitations

- Email and SMS reminders are not available.
- Web Push delivery to a real browser push service has not been verified end to end in this repository's tests; signing and encryption are unit tested.
- Dose entries are self-reported and not verified.
- Medication data is not shared with doctors or pharmacies.
