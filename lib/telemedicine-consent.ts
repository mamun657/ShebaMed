// Client-safe consent copy — shared by the booking UI and the API. Keep this
// module free of server-only imports (mongodb, livekit-server-sdk).
export const telemedicineConsentVersion = "2026-12-14";
export const telemedicineConsentText = [
  "Telemedicine consultation consent",
  "This consultation takes place by video with a doctor whose BMDC registration was manually verified by ShebaMed administrators.",
  "Video consultation is not suitable for emergencies. In an emergency call 999 or go to the nearest hospital.",
  "The doctor may decide that an in-person visit is needed instead of or after this consultation.",
  "The call is not recorded. Audio and video pass through ShebaMed's video server and are not stored.",
  "The doctor sees your name, age and the reason for this consultation. The doctor sees your medical records only if you separately share them through Doctor Access.",
  "The doctor is responsible for any medical advice or prescription given during the consultation.",
].join("\n");
