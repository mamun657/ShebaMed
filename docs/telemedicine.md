# Telemedicine (video consultations, appointments, digital prescriptions)

Status: the appointment and LiveKit consultation workflows are implemented
and locally tested with a local LiveKit server and simulated (Chromium fake)
camera and microphone. The project owner also reports a real-world pilot
through the actual website; the evidence categories are distinct. Production
deployment configuration, independent physical-device/network verification,
external security testing, and the licensing/data-residency requirements
below remain unverified or unresolved.

See [telemedicine pilot validation](./telemedicine-pilot-validation.md) for
the reported workflow and the separation between the real-world account and
local automated tests.

## Real-world pilot reported by the project owner

The project owner confirms that a real patient and a physician associated with
Chittagong Medical College used the actual ShebaMed website. They exercised
the appointment and consultation workflow, joined a LiveKit room, and
communicated through two-way real-time audio and video through consultation
completion. The reported sequence was:

**Patient booking → doctor confirmation → authorized joining → LiveKit room →
real-time audio/video → consultation completion.**

This is an owner-reported pilot, not an independently verified study. The
physician's association does not establish official institutional
participation or endorsement. No pilot date, call duration, clinical outcome,
or call log is claimed. See the linked
[pilot validation record](./telemedicine-pilot-validation.md) for evidence
limits.

## Architecture

```
Patient browser ─┐                                 ┌─ Doctor browser
                 │  HTTPS: login, booking, token    │
                 ▼                                  ▼
           ShebaMed (Next.js, app/api/[...path]) ── MongoDB
                 │  server-side only: LIVEKIT_API_KEY/SECRET
                 │  creates room + signs 60-second join tokens
                 ▼
           LiveKit SFU (separate server, WSS + UDP/TCP/TURN media)
                 └── webhooks (signed) ──► /api/telemedicine/webhook
```

- Every room belongs to exactly one appointment: `shebamed-appt-<appointmentId>`, created by the server, `max_participants: 2`. The browser never chooses a room, identity or role.
- `POST /api/telemedicine/token` re-checks on every call (initial join and rejoin): caller is the appointment's patient or doctor, the doctor is currently approved **and** BMDC-verified (manual, see doctor-access.md), status is CONFIRMED or IN_PROGRESS, now is between 10 minutes before the start and 30 minutes after the end, and the patient's telemedicine consent exists. Tokens allow camera, microphone, and reliable appointment-scoped data messages for temporary in-call chat and sharing-code delivery (no screen share or metadata changes). The messaging interface does not persist messages or codes.
- Cancellation, rejection, and completion commit the terminal appointment status and a durable room-termination task together. The web request attempts deletion immediately; failed attempts are recorded and retried with bounded exponential backoff by the supervised worker. A successful room deletion disconnects current participants. The token endpoint also atomically rechecks appointment ownership, status, and join window immediately before signing a 60-second token.
- LiveKit access JWTs are stateless. The self-hosted production config therefore disables automatic room creation (`room.auto_create: false`), while application tokens explicitly deny `roomCreate`. The app creates rooms through its authenticated server API before admitting participants. With this admission setting, a previously issued token cannot recreate a deleted room; successful `DeleteRoom` disconnects connected participants. **This is a LiveKit admission-control safeguard, not JWT revocation.** The exact deployed LiveKit version/configuration must pass the post-termination reconnect test before enabling telemedicine. If room deletion fails, access to any current room cannot be guaranteed to end until a retry succeeds; alert on `roomTerminationStatus: FAILED` and keep the supervised worker running.
- Webhook requests are signature-checked against the raw body, streamed with a 64 KiB limit, and deduplicated by LiveKit event ID. The endpoint must be publicly reachable by LiveKit over HTTPS in production; LiveKit delivery retries are helpful but not guaranteed.
- Booking never grants access to medical records. A doctor sees the patient's name, age and reason; records only through Doctor Access.
- Consultations are **not recorded**. No egress/recording service is deployed. Recording would need separate informed consent and a retention policy first.
- Video is gated by `TELEMEDICINE_ENABLED=true` plus the three LiveKit variables. When disabled, joining shows "Video consultations are not available yet" — there is no fake call.

## Environment variables (server-side only)

| Variable | Purpose |
|---|---|
| `TELEMEDICINE_ENABLED` | Must be exactly `true` (lowercase) in the Vercel **Production** environment, after LiveKit, HTTPS and TURN are ready. Keep unset or `false` otherwise. |
| `LIVEKIT_URL` | `wss://rtc.example.com` in production (`ws://127.0.0.1:7880` locally). Sent to the browser. |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | Used only on the server to sign tokens and manage rooms. Never in `NEXT_PUBLIC_*`, HTML, logs or responses. |
| `LIVEKIT_WEBHOOK_SECRET` | Optional. LiveKit signs webhooks with the secret of the key named in `webhook.api_key`; defaults to `LIVEKIT_API_SECRET`. |
| `NEXT_PUBLIC_APP_URL` | Exact HTTPS origin of the app (CSRF origin check). |

For LiveKit Cloud, use the project's exact WSS endpoint, typically `wss://<project-id>.livekit.cloud`, together with that same project's API key and secret. Do not add a room path or put credentials in the URL. The server converts `wss://` to `https://` for authenticated RoomService API calls; the original WSS URL is sent to browsers for media signalling.

The authenticated `GET /api/appointments` response contains `telemedicine` and a safe `telemedicineDiagnostics` object. It returns only requirement names, status, and a check timestamp—never API key/secret values. The response is `Cache-Control: no-store`. In production, `NEXT_PUBLIC_APP_URL` must be the exact HTTPS origin; the application rejects mutating requests if this does not match the deployed site. When static configuration is complete, the server also makes a cached (30-second), read-only LiveKit `listRooms` request to verify service reachability and credentials. If that check fails, the UI keeps calling disabled and identifies that the LiveKit API connection or credentials could not be verified. A green check confirms API authentication/reachability, not that cameras, microphones, UDP/TURN paths, or another participant work.

### Vercel production setup and diagnosis

Set these exact server-side variables in the Vercel project's **Production** environment:

```text
TELEMEDICINE_ENABLED=true
LIVEKIT_URL=wss://<project-id>.livekit.cloud
LIVEKIT_API_KEY=<LiveKit Cloud API key>
LIVEKIT_API_SECRET=<LiveKit Cloud API secret>
NEXT_PUBLIC_APP_URL=https://<your-production-app-domain>
```

`LIVEKIT_WEBHOOK_SECRET` is optional (defaults to `LIVEKIT_API_SECRET`). Do not prefix LiveKit credentials with `NEXT_PUBLIC_`. Environment-variable changes apply to new deployments; redeploy after adding or editing them. Confirm the deployment assigned to the production domain was built after the variables were set, not just a Preview deployment marked Ready.

While signed in as a patient, reload `/api/appointments` in browser Network tools. Check `telemedicine: true` and inspect `telemedicineDiagnostics.blockers` if false. The endpoint must be served from the production deployment and its response must not contain LiveKit credentials. `TELEMEDICINE_ENABLED`, all three required LiveKit values, a valid WSS URL and provider API authentication must pass. If the production browser shows a different result than the current deployment, verify the production domain's assigned deployment and Vercel environment scope; the endpoint is marked no-store, so browser caching should not preserve the old response.

## Local development

1. LiveKit server: official `livekit-server` v1.13.11 for Windows from https://github.com/livekit/livekit/releases/tag/v1.13.11, SHA-256 checked against that release's `checksums.txt` (the binary is not Authenticode-signed and the release has no GitHub build attestation; the checksum is the integrity check). It lives in `.tools/livekit/` (git-ignored) with a generated localhost-only `livekit.yaml` and `dev.env`.
   ```
   .tools/livekit/bin/livekit-server.exe --config .tools/livekit/livekit.yaml
   ```
   The local config sets `rtc.enable_loopback_candidate: true` so browsers on the same machine can connect over 127.0.0.1. Do not use that setting in production.
2. Set `room.auto_create: false` in `.tools/livekit/livekit.yaml`, then start the server. Put the values from `.tools/livekit/dev.env` and `TELEMEDICINE_ENABLED=true` into your own `.env.local` if you want calls in `npm run dev`. Camera/microphone work on `http://localhost`; any other origin needs HTTPS.
3. Local two-browser E2E test (isolated database, separate server on :3100, Chromium fake devices): `npm run test:e2e:telemedicine`. It refuses to run unless the database name starts with `shebamed_e2e_` and drops that database at the end.

## Production deployment

Templates: `deploy/livekit/` (`docker-compose.yml`, `livekit.production.yaml`, `Caddyfile`).

1. A Linux VM with a public IP for LiveKit, separate from the app. Provision it in a Bangladesh data centre to meet the residency requirement below. The supplied self-hosted config has `room.auto_create: false`; preserve this setting. For LiveKit Cloud, disable **Automatically create rooms on participant join** in project settings.
2. DNS: `rtc.example.com` (signalling, WSS) and `turn.example.com` (TURN/TLS) → the VM. Obtain certificates (Caddy does this for `rtc.`; use certbot for `turn.` or point both at one certificate).
3. Firewall: TCP 443 (Caddy → WSS), TCP 7881 (ICE/TCP), UDP 50000–60000 (media), UDP 3478 (TURN/UDP), TCP 5349 (TURN/TLS). Keep 7880 bound to 127.0.0.1.
4. Generate a long random key pair, store it in the host's secret store, and start: `LIVEKIT_KEYS="<key>: <secret>" docker compose up -d`.
5. App: set the variables above (`wss://`), confirm `NEXT_PUBLIC_APP_URL` is the HTTPS origin, run `npm run db:setup` (creates appointments, consents, sessions and prescription indexes), then set `TELEMEDICINE_ENABLED=true`.
6. Verify: `curl https://rtc.example.com/` → `OK`; a test call between two real devices on different networks (one on mobile data) before opening to patients.

Health and monitoring: container health check on `http://127.0.0.1:7880/`; LiveKit's Prometheus endpoint can be enabled with `prometheus_port`; alert on webhook failures, token-endpoint 503s, and terminal appointments whose `roomTerminationStatus` is `FAILED` or `RETRYING` beyond the 30-second lease. Keep the supervised app worker online: it retries room deletion every 15 seconds, with per-appointment backoff capped at five minutes and no automatic attempt limit. `npm run reconcile` also performs a one-shot retry. Back up MongoDB (appointments, consents, consultation_sessions, prescriptions, audit_events) with Atlas continuous backup or `mongodump`; LiveKit itself holds no persistent patient data.

## Compliance checklist (DGHS National Telehealth Guideline, published 8 April 2026)

Reviewed from the official PDF linked at https://dghs.gov.bd/pages/publications/6a2abe744bbf12a41ac7369e. This is an engineering checklist, not legal advice. **ShebaMed is not licensed, and working code does not make it compliant.**

| Requirement (guideline section) | Status |
|---|---|
| Independently operating telehealth web apps/apps need a licence; existing services must be licensed within three months of publication (3.2.1 f, 3.3.1 b, item 17) | **Open blocker.** No licence. Obtain one or integrate with the National Telemedicine Marketplace before offering services. |
| Clinical telehealth only by BMDC-registered doctors (3.2.1 g, 3.3.1 c, 12.3.1) | Implemented as a **manual** admin verification gate (search, booking, calls, prescriptions, Doctor Access). Not automated; admins must check the official BMDC source. |
| Patient knows the doctor's identity, qualifications and location (3.3.1 j) | Partly: name, specialty, workplace and BMDC number are shown. Qualifications are free text from registration. |
| Authentication that confirms patient and doctor identity (3.2.1 c, 3.3.1 k) | **Gap.** Password login only; phone numbers are not verified (no SMS OTP). Health ID / NID / BRN (12.5) are not collected. |
| Valid informed consent for telemedicine (2.2 b, 3.3.1 i) | Implemented: versioned consent per appointment, stored with a text hash. Legal review of the wording is still needed. |
| Limitations of telehealth notified; emergency escalation | Implemented in the consent text (not for emergencies; call 999). |
| Physician can access sufficient patient information before prescribing (3.3.1 h) | Through patient-controlled Doctor Access only; booking deliberately grants no record access. |
| Doctor responsible for advice/prescriptions; prescription engine (3.2.1 c/e) | Digital prescriptions are authored and issued only by the assigned verified doctor with an explicit attestation; versioned, never overwritten. |
| Records of telemedicine retained; upload to shared EHR as required by MOHFW (3.3.1 m) | Records are retained in MongoDB with an audit trail. No retention period is defined yet and no national EHR integration exists. |
| Patient data limited to Bangladesh; prefer Bangladeshi data centres (12.1.1 c) | **Open blocker.** The MongoDB Atlas cluster resolves to MongoDB, Inc. servers geolocated in Mumbai, India (IP geolocation, check the region in the Atlas UI). Groq (AI extraction and assistant) processes text outside Bangladesh. The LiveKit server must be hosted in Bangladesh. |
| Declared price list approved by the licensing authority (12.4, 12.6) | Fee is shown per doctor; no approval process. No payment processing is implemented. |
| Confidentiality policy, security policy, risk management plan (2.2 a, 2.4) | Not written. Technical controls exist (authz checks, audit logs, no recording, short-lived tokens); policies and an external security test are outstanding. |
