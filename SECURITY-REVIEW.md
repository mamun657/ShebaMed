# ShebaMed Security Review

## Scope

Repository-wide production-readiness review covering authentication, authorization,
medical record sharing, AI retrieval, MedAdhere, LiveKit telemedicine, MongoDB,
background workers, browser security, and deployment configuration.

## Severity summary

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | lib/db.ts | 167-186 | BMDC verification uniqueness was not enforced by MongoDB indexes, allowing concurrent duplicate registration or verification. | 9/10 |
| 2 | 🟡 MEDIUM | lib/medadhere-service.ts | 881-902 | Push subscription ownership could be reassigned between patients because updates used only a global endpoint hash. | 9/10 |

## Fixed findings

### 1. BMDC uniqueness

**Root cause:** Doctor registration and verification relied on application reads while
MongoDB stored only a non-unique normalized BMDC index.

**Impact:** Concurrent registration or verification decisions could allow the same
BMDC number to be associated with multiple doctor accounts, potentially enabling
restricted provider access.

**Fix:**

- Added a unique partial MongoDB index on `registrationNumberNormalized`.
- Added a unique partial MongoDB index for verified nested
  `bmdcVerification.registrationNumber` values.
- Preserved legacy-profile handling and application-level verification checks.

**Regression evidence:**

- BMDC integration suite passed: 25 targeted MedAdhere/BMDC tests.
- Full Vitest suite passed: 361 tests.
- The integration suite verifies duplicate registration and duplicate verification.

### 2. Push subscription ownership

**Root cause:** `addPushSubscription` performed an endpoint-hash-only update and
unconditionally assigned the caller's `patientId`.

**Impact:** A patient could potentially submit another patient's endpoint and
reassign that subscription, redirecting medication reminders to the wrong account.

**Fix:**

- Lookup subscriptions by endpoint hash before updating.
- Reject subscriptions owned by another patient with HTTP 409.
- Restrict the update filter to both endpoint hash and patient ID.

**Regression evidence:**

- The MedAdhate integration suite includes a cross-patient subscription attempt.
- Targeted and full Vitest suites passed.

## Additional implemented hardening

- Added `HSTS`, `Cross-Origin-Opener-Policy`, and DNS prefetch security headers.
- Added secure, HTTP-only, SameSite-Lax, explicitly expired session cookie handling
  for logout and password change.
- Added Idempotency-Key support for offline MedAdhere dose status and snooze retries.
- Added terminal-plan filtering to adherence calculations.
- Preserved patient-owned, role-owned, grant-owned, and prescription authorization checks.

## Remaining infrastructure blockers

- Real LiveKit room media, TURN/TLS, camera, microphone, reconnection, and stale-JWT
  behavior require LiveKit infrastructure and real browser/device testing.
- Real Web Push delivery requires configured VAPID keys, HTTPS, a persistent worker,
  a real push service, and a physical browser/device.
- Native Android exact alarms, reboot rescheduling, and iOS notification scheduling
  require a native Capacitor project and physical devices.
- A production MongoDB backup, restore, monitoring, and high-availability runbook
  require the production infrastructure owner.
- Bangladesh identity-verification, DGHS, data residency, consent, and medical
  licensing requirements require qualified legal/regulatory review.

## Verification evidence

- `npm run typecheck`: PASS
- `npm run lint`: PASS
- `npm test`: PASS — 31 files, 361 tests
- MedAdhere/BMDC integration: PASS — 25 tests
- `npm run build`: PASS
- Playwright: PASS — 70 passed, 20 skipped
- Localhost browser verification: PASS at `http://localhost:3000`
- `git diff --check`: PASS
- MongoDB disposable integration database: PASS
- LiveKit external infrastructure: BLOCKED
- Physical Android/iOS device alarms: BLOCKED
