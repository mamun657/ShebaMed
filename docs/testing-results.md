# Verification report

Delivery date: 14 November 2026 (Asia/Dhaka).

> **Historical snapshot.** This report records a specific workspace run on the
> date above. It is not a statement that these commands were rerun against the
> current repository or that a production deployment exists. See
> [benchmark and validation](./benchmark-and-validation.md) for newer,
> evidence-qualified summaries.

Every result below was produced by executing the command in this workspace against the configured MongoDB Atlas cluster and the configured Groq account.

The project owner separately reports a real doctor–patient consultation on the
actual ShebaMed website and a doctor-supervised Pulse comparison with medical
pulse-measurement equipment. These owner-reported activities are not part of
the 14 November automated test snapshot; see
[telemedicine pilot validation](./telemedicine-pilot-validation.md) and
[Pulse monitoring](./pulse-monitoring.md).

## Executed successfully

| Check | Command | Result | What it demonstrates |
|---|---|---|---|
| Production build | `npm run build` | PASS | Compiles in 7.4s, strict TypeScript passes, routes generate |
| Lint | `npm run lint` | PASS | 0 errors, 0 warnings |
| Type check | `npm run typecheck` | PASS | No TypeScript diagnostics |
| Dependency audit | `npm audit` | PASS | 0 vulnerabilities |
| Unit + integration suite | `npm test` | 41 passed | 3 files, no failures, no skipped tests |
| Security suite | `npm test` | 30 passed | Phone normalization, role/input boundaries, scope/capability matching, expiry and revocation rules, CSRF and ID handling |
| Document suite | `npm test` | 8 passed | Signature and size validation, extraction schema checks, selectable-PDF extraction, real PNG OCR, real scanned-PDF render and OCR |
| Live MongoDB suite | `npm test` | 3 passed | Duplicate phone under concurrency, recovery-code consumption and session invalidation, grant scope/expiry/revocation — against a real Atlas replica set |
| Browser e2e (desktop + mobile) | `npm run test:e2e` | 6 passed | Landing, registration, recovery, no-horizontal-overflow, full synthetic patient–doctor authorization workflow |
| Atlas connection | `npm run db:check` | PASS | `MongoDB ping succeeded` |
| Schema setup | `npm run db:setup` | PASS | 21 collections and all unique/TTL/compound indexes created, idempotent |
| Demo seed | `npm run seed:demo` | PASS | 2 synthetic patients, 1 approved doctor, 1 pending doctor, 5 documents, 2 grants, 1 request, 1 encounter |
| Admin provisioning | `npm run admin:create` | PASS | Admin created through the secure script; no public admin registration |
| Live Groq retrieval | manual API run | PASS | 6/6 questions answered with validated citations; unknown tests correctly refused |
| Browser load check | browser inspection | PASS | Landing, registration and patient dashboard render; registration issues recovery codes and issues a ShebaMed ID |

## Verified end-to-end scenario

The full 21-step scenario was executed against live MongoDB and live Groq:

| Step | Result |
|---|---|
| Register with mobile + password | 201, a ShebaMed ID was issued (identifier omitted) |
| Duplicate phone, international form `+880…` | 409 |
| Same phone, different role | 409 |
| Phone ownership state | `UNVERIFIED` |
| Upload original (GridFS) | 201, document stored privately |
| Doctor registers | 201, professional status `PENDING` |
| Pending doctor requests access | 403 `Admin review is required before requesting access` |
| Admin approves doctor | 200 |
| Sharing code → doctor request | 200, single-use code consumed |
| Patient approves 30-minute scoped grant | 200 |
| Doctor opens authorized original | 200, 1739 bytes streamed |
| Patient revokes | 200 |
| Doctor file read after revocation | 403 |
| Doctor AI query after revocation | 403 `No active permission` |

## Live AI answer behaviour

| Question | Behaviour |
|---|---|
| "Have I done an HbA1c test before?" | Answered 6.8 %, dated 2026-01-12, cited `synthetic-hba1c.pdf` p1 |
| "What was my previous CBC result?" | Answered 14.0 g/dL, dated 2024-08-20, cited `synthetic-cbc.png` p1 |
| "Which tests were performed in 2024?" | Answered from the 2024 record with its source |
| "Show my previous creatinine reports." | Correctly reported no supporting record |
| "Was hypertension mentioned…" | Reported not mentioned, cited all four searched sources |
| "Have I ever had a Lipase test?" | Correctly reported no supporting record |

Citations are validated server-side against the retrieved passage text and exact page number before an answer is returned.

## Not executed or out of scope

| Check | State | Reason |
|---|---|---|
| Independent security audit | NOT PERFORMED | Controlled synthetic-data MVP only |
| Clinical validation or certification | NOT PERFORMED | No clinical validation is claimed |
| Bengali OCR | NOT INCLUDED | English OCR data ships with npm. Bengali assets require a local traineddata source via `OCR_LANG_PATH` |
| Full application localization | PARTIAL | Bangla landing content, selected dashboard strings, and Bangla/English AI responses are implemented; other UI areas remain English |
| FHIR export and validation | NOT IMPLEMENTED | The internal model is FHIR-shaped; no exporter is claimed |
| Malware scanning of uploads | NOT IMPLEMENTED | Signature and size validation are implemented |
| Full account deletion workflow | NOT IMPLEMENTED | Documented as an operational gap |
| Original-report inline preview | NOT IMPLEMENTED | Originals download; inline preview is not implemented |
| Real patient deployment readiness | NOT CLAIMED | Phone ownership is deliberately unverified |

## Subsequent verification evidence

These are later results recorded separately from the 14 November snapshot;
they do not imply that every historical command was rerun.

| Date | Check and scope | Result | Limits |
|---|---|---|---|
| 25 Dec 2026 | Focused Graph RAG, graph-route authorization, MCP, Groq-tool tests; `npm test -- tests/medical-graph.test.ts tests/medical-graph.integration.test.ts tests/medical-graph-route.test.ts tests/mcp-tools.test.ts tests/groq-tools.test.ts --pool=forks --maxWorkers=1` | 5 files passed; 14 tests passed | `npm test` used the run-scoped disposable test database created by `scripts/test.mjs`; only the listed suites were run |
| 25 Dec 2026 | `npm run typecheck` | PASS | TypeScript check only; not a full build |
| 25 Dec 2026 | `npm run benchmark:graph-rag` | PASS; two synthetic records and three queries; entity and relationship precision/recall 1.00; provenance coverage 1.00; source recall 3/3 at K=5 for each retrieval method; per-method latency and precision are recorded in [Graph RAG and MCP](./graph-rag-mcp.md) | The script used and dropped a run-specific `shebamed_test_*` database and made no Groq calls. The configured test URI shared its base host/database path with the app URI, so cluster-level separation was not verified; the app database name was not used |
| 25 Dec 2026 | Documentation integrity checks | 139 relative Markdown links resolve; all 12 Mermaid blocks in the updated Graph RAG and system architecture references parse; tool/node/relationship lists, schema version, and benchmark command match source; `git diff --check` passes | Mermaid parsing used a temporary validator removed after use; Git reports only the existing LF-to-CRLF working-copy warning |
| 22 Dec 2026 | Direct Vitest run: `node .\node_modules\vitest\vitest.mjs run`; 30 test files completed | 363 passed; 73 skipped across 13 files; no failures reported | No `.env.local` loading or test MongoDB URI; skipped DB-dependent tests mean this is not a complete integration run |
| 22 Dec 2026 | Current Pulse signal benchmark (`camera-ppg-1.1.0`) | 16 expected-rate synthetic cases; 13 accepted and 3 rejected (18.75% rejection); accepted-case MAE 0.46 BPM, mean error +0.31 BPM, RMSE 0.68 BPM, 13/13 within ±5 BPM; no-pulse accepted 0/1 | Generated signals only; not camera recordings or real-patient/reference-device accuracy |
| 13 Dec 2026 | OCR benchmark over 15 synthetic labeled documents | 41/43 medicine names, 40/43 strengths, 35/43 frequencies, 37/43 durations | Synthetic fixtures and model run; not a clinical adjudication |
| Date not retained | Project-owner-reported telemedicine pilot | Real patient and physician associated with Chittagong Medical College reportedly used the actual website for booking, confirmation, authorized joining, LiveKit, two-way audio/video, and consultation completion | No retained pilot log, date, duration, institutional endorsement, or independent verification |
| Date not retained | Project-owner-reported doctor-supervised Pulse evaluation | Doctor reportedly compared camera BPM estimates with medical pulse-measurement equipment and found results satisfactory | No paired observations or numerical accuracy metrics are independently documented |

### Coverage interpretation

- **Unit tests:** the 22 December run includes current unit suites for RAG
  retrieval/citations, medication-plan and reminder logic, Pulse signal/API
  behavior, and authorization. The overall 363-pass count is the run result;
  it is not a module-specific score.
- **Database/integration tests:** MongoDB-dependent suites were skipped in
  that run because no test URI was configured. The separate 14 November
  snapshot reports 3 live database tests passed against an Atlas replica set.
- **Telemedicine:** local Playwright scenarios use two browser contexts,
  local LiveKit, and Chromium fake media; they are not real-person evidence.
  The owner-reported actual website pilot is a distinct evidence category.
- **Medication reminders:** unit tests verify scheduling, transitions,
  idempotency, retries, and push payload handling; they do not prove that a
  real device displayed a notification.
- **RAG:** the 14 November six-question live-Groq smoke test and the unit tests
  are distinct from a standardized retrieval/answer-quality benchmark, which
  has not been conducted.
- **Pulse:** the deterministic synthetic benchmark and the separately
  reported doctor-supervised equipment comparison are distinct. No clinical
  validation or device-accuracy claim is made.

## Defects found and fixed during this verification pass

| Defect | Root cause | Fix |
|---|---|---|
| `db:check` and `db:setup` failed with `querySrv ECONNREFUSED` | The local DNS resolver could not answer Atlas SRV queries | `lib/db.ts` now configures a resolver and retries; `MONGODB_DNS_SERVERS` makes it explicit |
| Database errors hid the real cause | The script printed one generic message | `scripts/database.ts` now prints the actual error and a specific hint |
| `[vitest-pool]: Worker forks emitted error` / `Worker exited unexpectedly` | `@napi-rs/canvas` 0.1.x segfaulted inside `pdfjs-dist` v6 image rendering | Upgraded to `@napi-rs/canvas` 1.x; scanned-PDF OCR now completes |
| `Property 'destroy' does not exist on type 'PDFDocumentProxy'` | `pdfjs-dist` v6 replaced `destroy()` with `cleanup()` | Updated `lib/processing.ts` |
| `Invalid factory url: … must include trailing slash` | `pdfjs-dist` v6 requires `standardFontDataUrl` for rasterization | Added a resolver-based `standardFontPath()` |
| `npm run lint` did not exist | ESLint was never installed | Added ESLint 9 with the flat config Next 16 ships, plus a `lint` script |
| 4 npm audit vulnerabilities (1 moderate, 1 high, 2 critical) | `pdfjs-dist` and `vitest` were below the patched versions | Upgraded both; added a scoped `minimatch` override. Audit now reports 0 |
| Playwright browsers missing | `npx playwright install chromium` had not been run | Documented and executed; 6/6 e2e tests now pass |
| e2e failures under parallel workers | Parallel workers collided on rate limits and the shared phone pool | `playwright.config.ts` now runs serially with `workers: 1` |
| Hydration mismatch warnings | A **browser extension** injected `bis_skin_checked`, `bis_register`, `__processed_` and `style="color-scheme: light"` before hydration. The server HTML contains none of these markers | Added `suppressHydrationWarning` on the root elements; the remaining warnings originate outside the app |
| Timezone-dependent date rendering | `toLocaleDateString`/`toLocaleString` without a fixed time zone can differ between server and client | Dates now render with an explicit UTC time zone |

## Reproduce

```powershell
npm ci
Copy-Item .env.example .env.local
npm run db:check
npm run db:setup
npm run admin:create
npm run seed:demo
npm run dev:all
```

In a second terminal:

```powershell
$env:E2E_ADMIN_PHONE="YOUR_ADMIN_PHONE"
$env:E2E_ADMIN_PASSWORD="YOUR_ADMIN_PASSWORD"
npx playwright install chromium
npm run test:e2e
```

`npm test` routes through `scripts/test.mjs`. When `TEST_MONGODB_URI` is
configured, it uses one run-scoped `shebamed_test_run_<20 hex>` database,
reuses its collections by clearing test documents and non-GridFS indexes
between serial integration files, and drops only that exact database in
`finally`. Test writes use `TEST_MONGODB_URI`, not the app's `MONGODB_URI`.
If an interrupted run leaves a database behind, `npm run test:db-cleanup`
shows only exact generated test-database name patterns; review the dry run,
ensure no test is using them, then pass `-- --apply` to remove those databases.

## Honest limits

This report reflects executed commands and observed responses in this workspace against the configured Atlas cluster and Groq account. It is not an independent audit, not a clinical validation, and not evidence of readiness for real patient deployment. Phone ownership is deliberately unverified; previously downloaded copies cannot be recalled after revocation.
