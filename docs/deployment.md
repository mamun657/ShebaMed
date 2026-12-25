# Deployment

Use Node.js 22.13+ or 24 LTS, npm ci, MongoDB Atlas or another replica set, private server-side environment variables and a separate worker. Run `npm run db:setup` as a controlled deployment migration before serving traffic, then run `npm run db:check` to verify connectivity and schema readiness (current schema version: 6). Both commands use `.env.local` when it exists and otherwise use environment variables injected by the deployment environment. Normal production medication requests only check the recorded schema version; they do not create collections or indexes. The worker backfills graph projections for already-processed records at startup. Native OCR dependencies need a compatible Linux/macOS/Windows environment.

Development: `npm run dev:all` starts the server and the worker together, or `npm run dev` and `npm run worker` in separate terminals. Production: `npm run build`, `npm start` and a supervised `npm run worker`. Public production origins must use HTTPS and NEXT_PUBLIC_APP_URL must match the exact origin; HTTP is permitted only for localhost/loopback testing. Mismatches are rejected as CSRF attempts. Never put database or AI keys in NEXT_PUBLIC variables.

## Production environment and services

Use the names and descriptions in `.env.example` as the environment-variable reference, but inject real values through the hosting provider's secret manager rather than deploying `.env.local`. At minimum, configure `MONGODB_URI` and `MONGODB_DB_NAME` for the production replica set, a unique random `AUTH_SECRET`, and `NEXT_PUBLIC_APP_URL` with the exact HTTPS origin. Configure `GROQ_API_KEY` server-side for AI and extraction. If push reminders are enabled, provide the VAPID public key, private key and subject; the private key must remain server-side.

Configure `GROQ_API_KEY` server-side for text answers, extraction, and (when enabled) speech services. Set `GROQ_STT_ENABLED=true` only after privacy review; the patient must consent before each transcription. English speech uses Groq TTS when `GROQ_TTS_ENABLED=true`. For Bangla speech, configure Azure with `AZURE_SPEECH_ENABLED=true`, `AZURE_SPEECH_REGION`, and `AZURE_SPEECH_KEY`. The user must separately consent before answer text is sent to either speech provider. Without a configured provider, compatible device-local voices are used where available. Answer and speech language are matched automatically to the latest meaningful message, including common Banglish.

MedAdhere responses include a `Server-Timing` header for database connection/acquisition, authentication, rate limiting, schema readiness, medication service work and total handler time. These measurements contain no patient identifiers or medical data and can be inspected in browser network tools or hosting-provider request logs. Patient API responses remain `Cache-Control: no-store`.

### MedAdhere unavailable after deployment

Development initializes collections and indexes automatically. Production deliberately does not; it requires the `schema_migrations.current` marker created by `npm run db:setup`. If the medication page reports that its data is unavailable, inspect the response for `/api/medadhere/schedule` (and its `Server-Timing` header). A `Database schema is not ready` response means the migration has not run against the same database used by the running app.

Run `npm run db:setup` and then `npm run db:check` with the production `MONGODB_URI` and `MONGODB_DB_NAME` supplied by the hosting environment. When running from a local checkout, load the production environment through your hosting provider's CLI into a private, ignored env file or export those variables in the shell first. Confirm the database name matches the app's production setting; do not use development credentials or commit the env file. The setup command is idempotent and creates the required collections and indexes. Do not make user requests initialize production schema.

Keep `TELEMEDICINE_ENABLED=false` until a separate production LiveKit service is deployed and reachable over WSS. Configure `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the app's server environment; `LIVEKIT_WEBHOOK_SECRET` is optional. The local binary and credentials under `.tools/livekit/` are development-only and are not part of the production app deployment. See [telemedicine.md](./telemedicine.md) for the external LiveKit deployment and compliance blockers.

Patient documents are persisted in MongoDB GridFS, not the web process's local disk. The web process must be paired with the supervised worker described below so uploaded documents progress beyond `UPLOADED`.

## Graph RAG and MCP operations

The current MongoDB schema migration is version 6. Run `npm run db:setup`
against the intended database before serving the upgraded application; it
creates `medical_graph_nodes`, `medical_graph_edges`, their patient/source
indexes, and the migration marker. Normal requests do not create or migrate
these collections. The persistent worker runs `backfillMedicalGraph` at
startup for previously processed clinical documents. This rebuilds the
projection from stored extraction/review data and does not rerun OCR or call
Groq. Monitor the worker logs for `medical_graph_backfill_failed`.

The authenticated MCP HTTP endpoint is `POST /api/mcp`. It uses the official
MCP SDK Streamable HTTP transport and the existing ShebaMed session; it does
not have a separate MCP API key, OAuth identity, or patient authorization
store. Require HTTPS, retain the application's session, origin, role, rate
limit, and grant controls, and do not expose it as an unauthenticated
third-party tool service. The endpoint accepts at most 1,000,000 bytes per
request and limits requests to 120 per authenticated caller per 15-minute
window. The in-app Groq adapter separately pins patient identity and limits calls/results;
LiveKit remains the audio/video service and is unrelated to MCP transport.

The synthetic Graph RAG benchmark makes no Groq calls:

```powershell
npm run benchmark:graph-rag
```

Set `TEST_MONGODB_URI` to a dedicated non-production test MongoDB deployment
where the process can create and drop a disposable `shebamed_test_*`
database. The script uses synthetic fixtures and drops its generated database
in a `finally` block. Never point it at a production deployment or use
`MONGODB_URI` as a substitute for `TEST_MONGODB_URI`. The benchmark prints its
results to the terminal and does not write a result artifact. See
[benchmark and validation](./benchmark-and-validation.md) for the most recent
measured run and its limits.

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

Do not deploy the worker on Vercel functions or another serverless platform that cannot keep a long-running Node process alive. The repository does not provision a production host or start a worker automatically. Deploy the web app and this worker as separate services, and point both at the same production `MONGODB_URI`, `MONGODB_DB_NAME`, and VAPID configuration.

### Persistent worker on a Linux VPS

The provided unit file is [shebamed-worker.service](../deploy/systemd/shebamed-worker.service). On a VPS:

1. Install the supported Node.js version and deploy the application source/build plus production `node_modules` to `/opt/shebamed/current`. The service runs `npm run worker`; this command also works with injected environment variables when `.env.local` is absent.
2. Create a restricted `shebamed` system account and `/etc/shebamed/worker.env` owned by root and readable by the service account only. Supply the same `MONGODB_URI`, `MONGODB_DB_NAME`, and all three `WEB_PUSH_*` settings used by the web application. Do not copy `.env.local` into the repository or print the private key in logs.
3. Review the unit's `WorkingDirectory`, `User`, `Group`, and `ExecStart` paths for the host, then install and start it:

   ```sh
   sudo install -m 0644 deploy/systemd/shebamed-worker.service /etc/systemd/system/shebamed-worker.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now shebamed-worker
   sudo systemctl status shebamed-worker
   sudo journalctl -u shebamed-worker -f
   ```

   `Restart=always` restarts a crashed process after five seconds. SIGTERM performs a graceful stop; worker exceptions and push failures are emitted as structured JSON without subscription endpoints or medicine details.
4. Run `npm run db:check` from a controlled deployment environment against the worker's exact database. Confirm a fresh `worker_heartbeats.lastSeenAt`, `status: RUNNING`, and the medication reminder heartbeat fields. The medication settings page also reports worker heartbeat, last reminder check, and latest device-specific push-service acceptance.
5. Monitor both `systemctl is-active shebamed-worker` and MongoDB worker heartbeat age. Alert if the heartbeat is older than 60 seconds, or on `medication_reminder_dispatch_failed`, `heartbeat_failed`, or repeated `pushFailed` events. Connect the host's monitoring/alerting system (for example, an alert manager or systemd `OnFailure` notification target); no email/SMS alert provider is configured by this repository. A healthy heartbeat proves only that the process is running, not that Android displayed a notification.

For managed Node hosting, choose a persistent background-worker service (not a scheduled function), set its restart policy to always, configure the same environment variables and MongoDB database as the web service, and send its logs/health metrics to an alerting system.

## Hosting

No hosted application was deployed. Cloudflare Workers/static hosting is not appropriate for this official MongoDB driver and native local OCR stack. Free local development is supported; hosting availability and pricing are not guaranteed.

Default English OCR data is installed through npm. Custom OCR languages require local traineddata or an explicitly configured Tesseract language source. Keep uploaded data on MongoDB/GridFS rather than an ephemeral web-server disk. Set Groq account usage/spend limits independently.
