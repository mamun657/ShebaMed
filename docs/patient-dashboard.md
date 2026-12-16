# Patient dashboard health measurements

The authenticated patient dashboard adds a compact patient identity card, a
self-reported health overview, a daily MedAdhere schedule summary, and a
weight/BMI history card to the existing patient workspace. The shared
workspace shell, navigation, medical-record statistics, and quick actions
remain in place. The overview no longer repeats the Recent records panel or
the medical-history promotion; records and history remain available through
their existing navigation destinations.

## Data flow and access

- `PatientDashboard` loads `GET /api/health/summary` and the existing
  `GET /api/medadhere/schedule?includeUpcoming=1` independently.
- Health logs are created with `POST /api/health/logs`; corrections use
  `PUT /api/health/logs/{id}` with an expected `version`.
- The catch-all API route authenticates using the existing session and only
  permits `PATIENT` accounts for the health endpoints. The patient ID always
  comes from the authenticated user, never from request data.
- Health API responses use the existing private, `no-store` JSON response
  convention. Mutations use existing origin checking, API rate limiting,
  bounded request parsing, and audit events.
- Medication status updates use the existing MedAdhere dose status endpoint,
  retain dose notes, and notify the existing medication and notification
  refresh mechanisms.
- The dashboard displays the authenticated user's existing `shebamedId` and
  name. It does not generate or migrate identifiers. The copy button writes
  that public ID with the Clipboard API and reports either success or failure;
  internal MongoDB IDs are not displayed as patient IDs.

## Storage and calculations

Health entries are stored additively in `health_measurements`, with patient
ownership, measurement instant, patient timezone, optional measured fields,
manual/patient-reported provenance, an idempotency key, and a version. The
database setup creates patient/time and patient/submission-key indexes.

Run `npm run db:setup` against the intended database to install the new
collection/indexes. The schema marker is version 2; production requires the
database setup to have completed before serving these endpoints. The setup is
idempotent and does not delete existing data.

BMI is calculated from the latest independently recorded height and weight:
`weightKg / ((heightCm / 100) ** 2)`. The unrounded value is retained until
display. Daily sleep and steps are read only from measurements in the current
patient-local calendar day. Weight history uses the last recorded weight per
local day over the last 30 calendar days; change is shown only when at least
two dates are available.

Today's medication progress counts only scheduled, non-PRN doses. Upcoming
doses remain in the denominator; only doses whose stored status is `TAKEN`
count as complete. Historical adherence calculations are unchanged.

## Validation and localization

The shared Zod schema validates partial logs, paired systolic/diastolic values,
finite numeric values, supported ranges, valid timestamps/timezones, and
future-dated entries. Corrections use optimistic version checks and preserve a
bounded correction history on the measurement document.

Dashboard labels are translated through the existing English/Bangla i18n
catalog. Measurements and medication schedules use the existing patient
timezone preference, falling back to Asia/Dhaka.

## Assets and responsive behavior

The animated source asset remains at `images/ShebaMed-Avatar.svg`; the
unchanged public copy is `public/images/ShebaMed-Avatar.svg`. It is rendered
unoptimized so the browser retains SVG animations. It is decorative only and
does not represent a sensor reading or diagnosis.

Dashboard-specific styles are in
`components/patient-dashboard/patient-dashboard.module.css`. The compact
identity card sits beside the dashboard date and health-log action. Dashboard
cards stack at narrower viewport widths, the health log uses an accessible
dialog, and dose updates use the same dialog with a mobile bottom-sheet layout.

## Verification

Focused calculation and validation tests are in
`tests/health-measurements.test.ts`. The Playwright dashboard journey uses
synthetic API fixtures; the health persistence integration tests use a
disposable test database. Never point test writes at a production or personal
database.

## Current limitations

The feature records patient-entered measurements and reports them as
self-reported. It does not interpret measurements, diagnose conditions, or
send health measurements to AI, analytics, or external services. Weight
history is limited to 30 local calendar days.
