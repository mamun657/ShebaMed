# Deployment

Use Node.js 22.13+ or 24 LTS, npm ci, MongoDB Atlas or another replica set, private server-side environment variables and a separate worker. Run `npm run db:setup` as a controlled deployment migration before serving traffic, then run `npm run db:check` to verify connectivity and schema readiness (current schema version: 3). Both commands use `.env.local` when it exists and otherwise use environment variables injected by the deployment environment. Normal production medication requests only check the recorded schema version; they do not create collections or indexes. Native OCR dependencies need a compatible Linux/macOS/Windows environment.

Development: `npm run dev:all` starts the server and the worker together, or `npm run dev` and `npm run worker` in separate terminals. Production: `npm run build`, `npm start` and a supervised `npm run worker`. Use HTTPS and set NEXT_PUBLIC_APP_URL to the exact origin; mismatches are rejected as CSRF attempts. Never put database or AI keys in NEXT_PUBLIC variables.

## Production environment and services

Use the names and descriptions in `.env.example` as the environment-variable reference, but inject real values through the hosting provider's secret manager rather than deploying `.env.local`. At minimum, configure `MONGODB_URI` and `MONGODB_DB_NAME` for the production replica set, a unique random `AUTH_SECRET`, and `NEXT_PUBLIC_APP_URL` with the exact HTTPS origin. Configure `GROQ_API_KEY` server-side for AI and extraction. If push reminders are enabled, provide the VAPID public key, private key and subject; the private key must remain server-side.

Keep `GROQ_STT_ENABLED=false` unless the organization has completed a privacy review and intentionally enabled consent-based transcription. When enabled, each recording is sent to Groq only after explicit user consent; Groq may retain inference data for up to 30 days for reliability and abuse monitoring unless Zero Data Retention is enabled. ShebaMed does not save raw audio. Text-to-speech remains browser-local unless Azure Speech or Groq TTS is explicitly enabled behind server-side credentials. Azure Speech is opt-in; the Bengali default uses the verified `bn-BD-NabanitaNeural` voice (Bangla Bangladesh locale), with `bn-BD-PradeepNeural` as the supported male option. Do not enable external transcription or synthesis for real patient data until the applicable clinical, privacy, legal, security, and operational reviews are complete.

MedAdhere responses include a `Server-Timing` header for database connection/acquisition, authentication, rate limiting, schema readiness, medication service work and total handler time. These measurements contain no patient identifiers or medical data and can be inspected in browser network tools or hosting-provider request logs. Patient API responses remain `Cache-Control: no-store`.

### MedAdhere unavailable after deployment

Development initializes collections and indexes automatically. Production deliberately does not; it requires the `schema_migrations.current` marker created by `npm run db:setup`. If the medication page reports that its data is unavailable, inspect the response for `/api/medadhere/schedule` (and its `Server-Timing` header). A `Database schema is not ready` response means the migration has not run against the same database used by the running app.

Run `npm run db:setup` and then `npm run db:check` with the production `MONGODB_URI` and `MONGODB_DB_NAME` supplied by the hosting environment. When running from a local checkout, load the production environment through your hosting provider's CLI into a private, ignored env file or export those variables in the shell first. Confirm the database name matches the app's production setting; do not use development credentials or commit the env file. The setup command is idempotent and creates the required collections and indexes. Do not make user requests initialize production schema.

Keep `TELEMEDICINE_ENABLED=false` until a separate production LiveKit service is deployed and reachable over WSS. Configure `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the app's server environment; `LIVEKIT_WEBHOOK_SECRET` is optional. The local binary and credentials under `.tools/livekit/` are development-only and are not part of the production app deployment. See [telemedicine.md](./telemedicine.md) for the external LiveKit deployment and compliance blockers.

Patient documents are persisted in MongoDB GridFS, not the web process's local disk. The web process must be paired with the supervised worker described below so uploaded documents progress beyond `UPLOADED`.

## DNS resolution for Atlas SRV URIs

A `mongodb+srv://` URI is resolved through DNS SRV and TXT lookups. On networks where the local resolver refuses or filters those queries, the connection fails with `querySrv ECONNREFUSED` even though the credentials and cluster are correct.

`lib/db.ts` handles this in two ways:

1. It applies `MONGODB_DNS_SERVERS` (comma-separated) to the Node resolver when the variable is set.
2. If a lookup fails with a resolver error and no explicit resolver was configured, it retries once with a public resolver (`1.1.1.1`, `8.8.8.8`).

If both paths fail, the error names the cause and states the fix instead of printing a generic failure:

```
MongoDB host could not be resolved
The local DNS resolver cannot answer SRV queries for this Atlas cluster.
Set MONGODB_DNS_SERVERS=1.1.1.1,8.8.8.8 in .env.local, or point MONGODB_URI at a local MongoDB replica set.
```

Verify resolution before starting the application:

```powershell
npm run db:check
```

An alternative is to use a standard (non-SRV) Atlas URI with an explicit `replicaSet` parameter, which avoids SRV lookups entirely.

## Worker requirement

OCR rasterization, Groq extraction, retry recovery, expiration-event logging, and failed LiveKit room-termination retries run in `scripts/worker.ts` as a separate long-lived process. Processing jobs persist in MongoDB with leases and bounded attempts; room termination remains queued with backoff until success. A worker restart resumes both kinds of work. A host that never runs the worker will leave uploads stuck in `UPLOADED` and failed room deletions unretried.

The worker needs native canvas support for PDF rasterization. `@napi-rs/canvas` 1.x and `pdfjs-dist` v6 must stay on the pinned versions together: `pdfjs-dist` v6 calls `standardFontDataUrl` and `cleanup()` and rasterizes images through the native canvas bindings, and an older `@napi-rs/canvas` segfaults inside that path.

Do not deploy the worker on a serverless platform that cannot keep a long-running Node process alive.

## Hosting

No hosted application was deployed. Cloudflare Workers/static hosting is not appropriate for this official MongoDB driver and native local OCR stack. Free local development is supported; hosting availability and pricing are not guaranteed.

Default English OCR data is installed through npm. Custom OCR languages require local traineddata or an explicitly configured Tesseract language source. Keep uploaded data on MongoDB/GridFS rather than an ephemeral web-server disk. Set Groq account usage/spend limits independently.
