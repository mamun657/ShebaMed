# Guest preview and remaining frontend integrations

This note distinguishes the **Guest Workspace preview** from authenticated
application modules. It replaces the earlier plan that described appointments,
telemedicine, and medication workflows as unimplemented; those workflows now
exist in the authenticated application.

## Guest Workspace boundary

The guest workspace is a visual preview built from fictional fixtures. It does
not read or write authenticated patient records, appointments, prescriptions,
medication plans, pharmacy data, or clinical encounters. The static demo
features and current status are tested in `tests/frontend-demo.test.ts` and
documented in [competition-demo.md](./competition-demo.md).

## Authenticated modules already implemented

- Patient records, document processing, patient-controlled doctor/pharmacy
  access, doctor and pharmacy workspaces, outpatient encounters, and
  consultation appointments are implemented in the authenticated app.
- Telemedicine uses LiveKit behind server-issued tokens and appointment
  authorization. See [telemedicine](./telemedicine.md).
- MedAdhere has MongoDB-backed plans, dose history, in-app reminders, optional
  Web Push, and bounded offline queueing. See [MedAdhere](./medadhere.md).
- Pulse captures and analyzes rear-camera frames in the browser, then saves
  accepted measurements through a patient-only API. It is not clinically
  validated.
- The patient dashboard includes patient-entered health logs and related
  summaries. See [patient dashboard](./patient-dashboard.md).
- Pharmacy workflows record authorized assistance and dispensing provenance;
  they do not represent commerce or prescribing.

## Genuinely unimplemented or incomplete integrations

The repository does not implement a pharmacy catalogue with verified live
inventory, prescription-backed purchase/order flow, payment processing, or
medicine delivery. Pharmacy assistance and dispensing records are separate
from those future commerce capabilities.

There is no FHIR API/export, conformance-certified mapping, national EHR
connection, or external hospital-system synchronization. Candidate resource
mappings are described in [interoperability readiness](./interoperability.md).

Native Android/iOS applications and guaranteed exact medication alarms are
also absent. Browser Web Push and IndexedDB are not substitutes for native
alarm/reboot behavior; see [MedAdhere](./medadhere.md).

## Integration rule

Future UI integrations must use the authenticated API and preserve existing
role, ownership, consent, and provenance checks. Never connect guest fixtures
to patient collections or represent synthetic preview data as real clinical
records.
