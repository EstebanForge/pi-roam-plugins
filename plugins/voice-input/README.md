# Voice Input

Dictate into the Pi Roam composer: a mic button beside Send opens voice mode, where a pause ends an utterance, which is transcribed and inserted at the caret. Speech runs on the plugin's own Parakeet speech server on the Pi's machine (or an address you give), with the browser's speech recognizer as the fallback. Ported from pi-couch's dictation stack.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-voice-input
```

The speech server ships with the plugin: `pi-speech` (Go, in `speech/`), built for each system into `bin/pi-speech-<system>-<arch>` (sherpa-onnx Parakeet TDT v3; 16 kHz mono s16 WAV in, `{"text"}` out, `GET /healthz`). A packaged install has `bin/`; a source install fetches its system's binary from the repository's `release` branch (pinned by size and sha256 in `lib/executables.ts`). By default the plugin runs it itself on a free loopback port.

The model (Parakeet TDT 0.6B v3 int8, about 641 MB) is not shipped: the **Voice input** settings page offers **Download Parakeet v3 (641 MB)** when it is missing. It goes into the Pi's cache folder (`estebanforge.voiceinput/models/parakeet-tdt-0.6b-v3-int8`), each file checked by size and sha256, with progress shown on the page; a model folder set in the settings is used as it is, and an existing `~/.local/share/sherpa-onnx/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` is picked up without a download.

## How it works

- **The button.** A mic `IconButton` in the composer's `controls` slot, immediately left of Send. A tap turns voice mode on (the microphone opens); a second tap turns it off (the utterance in flight is finished and transcribed). While transcribing or polishing it shows the work.
- **Voice mode streams.** One microphone stream stays open; a local voice-activity detector (RMS with hysteresis, tunable by the pause preference) cuts each utterance at a pause; every utterance is decoded, resampled to 16 kHz mono s16 WAV and sent while the microphone keeps listening, so text appears utterance by utterance instead of one clip per tap.
- **The status chip.** A small row in the composer's `below` slot: "Listening…" with a live level meter and a Cancel ×, "Transcribing…" / "Improving transcript…", an error with Dismiss, and — before anything is pressed — why the speech server is not ready (starting, loading the speech model, unreachable at its address, not set up, failed) or that polish is on without a key. The sidecar's `/healthz` answers `{"ready":false}` while the model warms and `{"ready":true}` once it can decode (`ok` from an older build counts as ready). It owns the controller's lifetime, so a phone's More menu unmounting the button does not stop voice mode.
- **One controller per composer.** Keyed by where the composer writes (workspace, session, conversation): a subagent's composer or a session switch never crosses recordings, and leaving the composer stops one in flight.
- **The speech server as the plugin's own process.** With "Run the speech server here" on (the default), the Pi's server spawns the bundled `pi-speech` on a free loopback port, restarts it with a doubling backoff should it die, ends it when the Pi ends (its standard input closes), and passes it only an allowlist of the environment (never the Pi's secrets). A change of the binary or model folder restarts it. Set an address instead to use a server already running; leave the address empty to use the browser's own recognizer.
- **Relay.** The browser never talks to the speech server directly. `GET /x/estebanforge.voiceinput/probe?workspace=…` answers where speech runs, how the setup stands and whether a polish key is there; `POST …/transcribe?workspace=…` relays the WAV body (900 s budget); `POST …/polish?workspace=…` runs the cleanup; `POST …/log` writes the page's voice diagnostics into the server's log (a phone's console is out of reach). Every route is for a signed-in person only (the page sends the sign-in token from `localStorage` as `Authorization: Bearer`) and reads the settings in effect at the composer's workspace.
- **Voice mode on the session's worker.** While a person's microphone listens, the page holds `VoiceMode` on the conversation's worker (Send permission): while anyone's voice mode is on there, the conversation's prompt asks the agent for short, plain spoken answers. Closing the page ends it.
- **Polish (per person, off by default).** After the sidecar answers, the raw transcript text (never the audio) goes to a Gemini model: spelling, grammar, punctuation, keeping the person's language. One call, temperature 0, `thinkingLevel: MINIMAL`, ~20 s budget, no retries (pi-couch ADR-0019). Any failure keeps the raw transcript.
- **Fallback.** When the speech server address is empty, the button uses the browser's own Web Speech recognizer (`SpeechRecognition` / `webkitSpeechRecognition`, Chromium only). It sends audio to the browser vendor's service, so it is never used while a speech server is configured.
- **Insertion.** Each transcript is inserted at the caret with a trailing space. On a desktop the focus returns to the field after the last one; on a touch screen it does not.

## Settings

A Pi Roam settings thing (`estebanforge.voiceinput.settings`), seeded in Pi, overridable per place (Override here): Plugins → Voice input, or its Settings face. Read needs Viewer, edit needs Editor.

| Setting                      | Default                         | Meaning                                                                                                    |
| ---------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Run the speech server here   | on                              | The plugin spawns the dictate sidecar itself, on a free loopback port.                                     |
| Sidecar binary               | `""`                            | Path to `dictate-sidecar`. Empty: `dictate-sidecar` on `PATH`, else `~/Apps/sherpa-onnx/dictate-sidecar/`. |
| Model folder                 | `""`                            | The Parakeet model folder. Empty: `~/.local/share/sherpa-onnx/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`. |
| Sidecar address              | `127.0.0.1:8100`                | When not running it here: the server's `host:port` (or an http URL). Empty uses the browser's recognizer.  |
| Polish model                 | `gemini-3.5-flash-lite`         | The Gemini model name.                                                                                     |
| API key environment variable | `GEMINI_API_KEY`                | Read when no key is saved in Pi's Secrets.                                                                 |
| Polish prompt                | pi-couch's proofreader template | The system prompt sent with the transcript.                                                                |

The **Gemini API key** is not a setting: the Settings part writes it into Pi's **Secrets** (never shown again; a Remove button clears it), and when no key is saved the environment variable named above is read as the fallback.

## Your settings → Voice input (preferences)

Per person, on every browser and conversation:

- **Polish transcripts** (off): clean up what you dictate with the model.
- **When to polish** (at the end): _at the end_ keeps each phrase's raw text until you stop voice mode, then polishes the whole transcript once and inserts it (raw if polish fails; Cancel discards it); _after each phrase_ polishes every phrase about a second after you pause. With polish off the text is inserted per phrase either way. A short "Transcript improved" / "Polish failed — raw text used" note shows under the composer after a pass.
- **Polish prompt** (pi-couch's proofreader template): the system prompt sent with your transcripts when polish is on; saved when the field loses focus, empty falls back to the template.
- **Pause before sending** (0.8 s): how long you stop speaking before an utterance is transcribed.

## Building the speech server

```sh
npm run build:speech        # needs Go 1.27+ and a C toolchain: builds bin/pi-speech-<system>-<arch> and copies its shared libraries beside it
node scripts/pin-executables.mjs   # after publishing bin/ to the release branch: pins sizes and sha256 in lib/executables.ts
```

The binary links sherpa-onnx and onnxruntime as shared libraries (`libonnxruntime.so`, `libsherpa-onnx-c-api.so`, `libsherpa-onnx-cxx-api.so` on Linux; `.dylib` on macOS; `.dll` on Windows), shipped beside it in `bin/`; its rpath is `$ORIGIN` (`@loader_path` on macOS), so it finds them in its own folder anywhere. A source install fetches the libraries along with the binary into the Pi cache.

`.github/workflows/speech.yml` builds `speech/` for linux-x64, linux-arm64, darwin-arm64, darwin-x64 and windows-x64 and, on a `voice-input-v*` tag (or a manual run with publish), pushes the binaries to the `release` branch under `plugins/voice-input/bin/`.

## Limits

- An utterance is cut at 30 s; the relay allows 900 s per request.
- The microphone needs a secure context and a browser with `MediaRecorder`; the shells grant `RECORD_AUDIO` themselves.
- Polish only runs on the speech server path; Web Speech transcripts are inserted as the recognizer gave them.
