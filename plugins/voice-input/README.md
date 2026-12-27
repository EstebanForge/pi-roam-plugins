# Voice Input

Dictate into the Pi Roam composer: a mic button beside Send records a clip, transcribes it through the local Parakeet v3 sidecar, and inserts the text at the caret. Ported from pi-couch's dictation stack.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-voice-input
```

The transcription sidecar is a separate service on the Pi's machine (loopback only, `127.0.0.1:8100`): the same `sherpa-dictate` unit pi-couch uses (`POST /transcribe` takes a 16 kHz mono s16 WAV, at most 20 MB, and answers `{"text": "..."}`; `GET /healthz` answers `ok`).

## How it works

- **The button.** A mic `IconButton` in the composer's `controls` slot, immediately left of Send. Click it to start recording; the icon turns into a stop circle while recording; click again to stop and transcribe. While transcribing it is disabled.
- **The status chip.** A small row in the composer's `below` slot (centred under the frame): "Listening…" with a live mic level meter and a Cancel × while recording, "Transcribing…" and "Improving transcript…" with the WorkingMark comet while the server works, or the failure text with Dismiss. It owns the recording's lifetime, so a phone's More menu unmounting the button does not stop a recording.
- **One controller per composer.** Keyed by where the composer writes (workspace, session, conversation): a subagent's composer or a session switch never crosses recordings, and leaving the composer stops one in flight.
- **Capture.** `MediaRecorder` records the microphone, `decodeAudioData` turns the clip back into samples, the mono mix is resampled to 16 kHz (OfflineAudioContext, linear fallback) and encoded as the 44-byte-header s16 WAV the sidecar decodes. No AudioWorklet, so no worklet script route and no CSP change; it works in desktop Chrome, Firefox and Safari, installed PWAs and the Android and desktop shells.
- **Relay.** The browser never talks to the sidecar: it is loopback-only on the Pi's machine and a phone reaches it through the Pi. `POST /x/estebanforge.voiceinput/transcribe?workspace=…` relays the WAV body with a 900 s budget (batch Parakeet on CPU can run slower than realtime on a long clip); `GET .../probe?workspace=…` reports whether a sidecar is configured, whether it answers `/healthz`, and whether the polish pass is on. Every route is for a signed-in person only (the page's fetches carry the sign-in token kept in localStorage as an `Authorization: Bearer` header: Pi Roam sets no cookie), and reads the settings in effect at the workspace the composer writes in.
- **Fallback.** When the sidecar address is empty, the button uses the browser's own Web Speech recognizer instead (`SpeechRecognition` / `webkitSpeechRecognition`), which only Chromium browsers ship. It sends audio to the browser vendor's service, so it is never used while a sidecar is configured, even when the sidecar is down.
- **Polish (optional, off by default).** After the sidecar answers, the raw transcript text (never the audio) goes to a Gemini model for cleanup: spelling, grammar, punctuation, keeping the person's language. One call, temperature 0, `thinkingLevel: MINIMAL`, ~20 s budget, no retries (pi-couch ADR-0019). Any failure keeps the raw transcript: dictation never breaks because the polish pass is down.
- **Insertion.** The transcript is inserted at the caret as a person's insert (with a trailing space). On a desktop the focus returns to the field afterwards; on a touch screen it does not, so the keyboard is not raised unasked.

## Settings

A Pi Roam settings thing (`estebanforge.voiceinput.settings`), seeded in Pi when the plugin loads, overridable per place (Override here) like the other plugins' settings: edit it from the Voice input settings page (Plugins → Voice input, or its Settings face). Read needs Viewer, edit needs Editor.

| Setting                      | Default                         | Meaning                                                                                                                                     |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidecar address              | `127.0.0.1:8100`                | The Parakeet sidecar's `host:port` (or an http URL). Empty disables it and the page falls back to Web Speech.                               |
| Polish transcripts           | off                             | Run the transcript cleanup pass. Turning it on is the consent to send the transcript text to the model.                                     |
| Polish model                 | `gemini-3.5-flash-lite`         | The Gemini model name.                                                                                                                      |
| API key environment variable | `GEMINI_API_KEY`                | Name of the environment variable in the Pi server's environment holding the model's API key. The key itself is never stored in the setting. |
| Polish prompt                | pi-couch's proofreader template | The system prompt sent with the transcript.                                                                                                 |

## Limits

- A clip is capped at 10 minutes (about 19 MB of 16 kHz mono s16 WAV, under the sidecar's 20 MB ceiling) and the relay allows 900 s to transcribe it.
- The microphone needs a secure context (the Pi's loopback address or an allowed https host) and a browser with `MediaRecorder`; the shells grant `RECORD_AUDIO` themselves.
- Polish only runs on the sidecar path; Web Speech transcripts are inserted as the recognizer gave them.
- The polish pass runs before insertion, not after: the composer API inserts at the caret and cannot swap a transcript once written.
