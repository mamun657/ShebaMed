# Voice conversations

The assistant supports continuous microphone conversations and text chat. Voice
recordings are sent to Groq Whisper only when `GROQ_STT_ENABLED=true` and the
patient explicitly consents. ShebaMed does not store raw microphone audio.
Groq may retain inference data according to the account's data controls and
provider terms.

`GROQ_STT_MODEL` defaults to `whisper-large-v3`. Automatic language mode omits
the language hint so Whisper can recognize multilingual English/Bangla speech
and code-switching; explicit language settings send the corresponding `en` or
`bn` hint. Audio is limited to 10 MB and checked against its declared media
type. The recognized transcript is shown for review and editing; it is not
sent to the assistant until the patient submits it.

Answer generation remains on Groq. English spoken responses use Groq TTS when
`GROQ_TTS_ENABLED=true`. Bengali spoken responses use Azure Speech when
`AZURE_SPEECH_ENABLED=true` and its region and key are configured. The patient
must separately consent before answer text is sent to either speech provider.
Otherwise, or if server speech fails, the assistant attempts a compatible
device-local voice. Spoken language follows the detected answer language.

Voice controls include consent, pause/resume, mute, send-turn, interrupt,
restart, switch-to-text, and end-conversation. Stopping or ending the session
releases microphone tracks. Provider behavior and real-world Bengali speech
quality have not been independently evaluated with live service calls.
