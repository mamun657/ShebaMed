# Doctor access

Only an active, admin-reviewed doctor can redeem a sharing code. A patient creates a random 16-character base64url code (96 random bits), valid ten minutes. Only its keyed hash is stored. Redemption atomically consumes the code and creates a PENDING request; no access is granted.

Doctor Access works independently of appointments and video calls, so patients can share in person or remotely. Patients may display a QR code containing only the one-time credential, copy it, or use the device share sheet. Doctors can scan it where camera support is available or enter the code manually. Camera access is optional. Every route still redeems through the same `/api/access/request` endpoint and follows the same patient approval and grant checks.

Doctors may request READ_RECORDS, QUERY_MEDICAL_HISTORY, ADD_CLINICAL_DOCUMENT and CREATE_OUTPATIENT_ENCOUNTER capabilities. The patient sees the request and can approve only a subset; unrequested capabilities cannot be added to the grant. Patient approval also chooses 30 or 60 minutes and scope (all, selected documents, lab, prescription or clinical notes). Approval and consent insertion are transactional. Duration starts at approval.

Patient request cards show the requesting doctor's name and ShebaMed ID, plus the BMDC verification snapshot and registration number when available. Patients review and set the actual permissions; request submission or code generation never grants access.

Each protected request checks the authenticated role, doctor review status, patient ID, active grant, scope, capability, expiration and revocation. Read and query scopes are matched within the same grant, preventing capability borrowing across differently scoped grants. Write permissions authorize adding new records to the patient; document read scope does not automatically reveal newly added records.

Patients revoke grants server-side. New reads, downloads and AI queries fail. Existing page data or already-downloaded documents cannot be remotely erased. An in-progress download authorized before revocation may finish. Expiration is enforced without waiting for background cleanup; the worker separately records expiration events.

## Pharmacy access

Admin-approved pharmacy accounts use the patient-generated, single-use sharing code and patient approval flow, but requests and grants are stored separately from doctor grants. A pharmacy grant binds a staff account and pharmacy profile identity to the patient, scope, capabilities and expiry. It cannot grant doctor encounter or clinical-document capabilities. Scope, duration and revocation are checked server-side on each request. Updating pharmacy registration details returns the account to pending review and revokes its active grants.

Pharmacy uploads and activity records carry pharmacy, staff, source, timestamp and verification provenance. Pharmacy activity is not clinician-verified. A dispensing record documents supply only; it does not establish consumption.

## BMDC registration verification

Doctors register with a BMDC registration number, normalized (trimmed, uppercased, whitespace collapsed, separators tightened) and stored as `doctor_profiles.registrationNumberNormalized`. Registration rejects a number already used by another doctor account with a 409; the check is application-level because legacy data may contain duplicates.

Verification is manual only — there is no automatic check against BMDC systems. An administrator reviews the doctor in the admin workspace and either marks the registration verified against the official BMDC online register or the doctor's certificate (`POST /api/admin/doctor-verification`, `VERIFY` requires a method, a reference describing what was checked, and an attestation), rejects it (`REJECT` requires a reason and also sets the account `professionalStatus` to `REJECTED`), or resets it to unverified (`RESET`, also returns the account to `PENDING`). Only a verified doctor can then be approved via `/api/admin/review`; approving first fails with 409. A number already verified for another doctor cannot be verified again.

`doctor_profiles.bmdcVerification` stores `{ status, registrationNumber, method, reference, reason, decidedAt, decidedBy, automated: false }`. The stored `registrationNumber` is the snapshot that was checked; if the profile's current number no longer matches it, the computed status falls back to `UNVERIFIED`. Every decision appends an event to `doctor_verification_events` (never updated or deleted) inside the same transaction as the state change, plus an `audit_events` row.

`requireVerifiedDoctor` is the single server-side gate for telemedicine: patient doctor search, receiving bookings, starting consultations and issuing digital prescriptions must call it. `GET /api/doctors` lists only approved, active, BMDC-verified doctors with public fields. Doctors approved before verification was required keep record access but are not available for telemedicine until verified.
