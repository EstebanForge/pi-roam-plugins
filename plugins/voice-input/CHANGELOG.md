# Changelog

## [0.1.1] - 2026-12-30

### Fixed

- removing the downloaded model no longer leaves own mode stuck at "no process manager": the runtime keeps the own process slot open and replaces the stopped process with a fresh one (its child starts on the next probe), and closing the speech service stops that replacement too. A remove requested while a download is running does nothing instead of stopping the speech process.

### Changed

- the server's speech process, model download, model listeners and runtime paths moved into `lib/runtime.ts` (`VoiceRuntime`), one instance per server generation owned by the facet. The route handlers moved to `routes.ts` (`createVoiceRoutes(runtime)`), and the Gemini keys' document and local contract moved to `keys.ts`. No module-level mutable state remains in `server.ts`, which is now facet wiring only.

## [0.1.0] - 2026-12-27

### Added

- The speech server ships with the plugin: its source is in `speech/` (Go, sherpa-onnx Parakeet TDT v3), built by `npm run build:speech` into `bin/pi-speech-<system>-<arch>`; a source install fetches its system's binary from the `release` branch (pinned by size and sha256 in `lib/executables.ts`); CI builds linux-x64, linux-arm64, darwin-arm64, darwin-x64 and windows-x64 (`.github/workflows/speech.yml`).
- The speech server's shared libraries (sherpa-onnx, onnxruntime) are copied beside the binary into `bin/` by `npm run build:speech` and fetched with it on a source install; the binary's rpath is `$ORIGIN` (`@loader_path` on macOS) so it runs from anywhere.
- Parakeet v3 download from the settings page: **Download Parakeet v3 (641 MB)** when the model is missing (into the Pi cache, size and sha256 checked, progress shown) and **Remove downloaded model**; a model folder set in the settings is used as it is, and an existing `~/.local/share/sherpa-onnx` model is picked up without a download. The composer's status line says "Parakeet v3 is not downloaded" until it is.

- "When to polish" preference: _at the end_ (default) keeps each phrase's raw text while you speak and polishes the whole transcript once when you stop voice mode, inserting it then (raw if polish fails; Cancel discards it); _after each phrase_ is the previous behaviour.
- A short flash under the composer after a polish pass: "Transcript improved" or "Polish failed — raw text used".
- The status line says "Loading the speech model…" while the sidecar's `/healthz` reports `{"ready":false}` (the sidecar now listens at once and loads the model in the background; an older sidecar's plain `ok` still counts as ready).

### Changed

- Voice mode streams: one microphone session stays open while the person speaks, a local VAD cuts each utterance at a pause, and every utterance is transcribed and inserted as it finishes (no more one clip per tap).
- The speech server is the plugin's own process by default: the Pi's server spawns the dictate sidecar on a free loopback port, restarts it with backoff, ends it with the Pi, and passes only an allowlist of the environment. An address still works (Sidecar address), as does the browser's recognizer (empty address).
- The Gemini key lives in Pi's Secrets (set and removed on the settings page), with the configured environment variable as the fallback.
- Polish on/off and the pause before an utterance ends are the person's preferences (Your settings → Voice input), not place settings.
- The status chip shows why the speech server is not ready before anything is pressed (starting, unreachable, not set up, failed) and warns when polish is on without a key.
- The settings thing is version 3 with migrations from versions 1 and 2 (values and state): the polish prompt moved to the person's preferences (Your settings → Voice input → Polish prompt), leaving the place the speech server, the polish model and the key's environment variable.
- While a person's voice mode is on, the conversation's prompt section asks the agent for short, plain spoken answers (`VoiceMode` on the session's worker, gated on Send).
- New `POST /x/estebanforge.voiceinput/log` route: the page's voice diagnostics go to the server's log.

## [0.1.0] - 2026-12-27

### Added

- Initial `estebanforge.voiceinput` plugin, ported from pi-couch's dictation stack: a mic button beside Send in the composer (the transcript's `controls` slot), a status chip under the composer frame (`below` slot), recording through MediaRecorder with the clip resampled to 16 kHz mono s16 WAV, transcription through the local Parakeet v3 sidecar (`POST /transcribe`), an optional transcript polish pass (Gemini text cleanup, off by default), and the browser's Web Speech recognizer as the fallback when no sidecar is configured.
- Routes authenticate with the page's sign-in token as a bearer header (the 401 fix for the phone shell and any browser without a cookie); every route names the composer's workspace (the transcribe request too, fixing its 400).
- Settings as a Pi Roam settings thing (`estebanforge.voiceinput.settings`), seeded in Pi and overridable per place: sidecar address, polish on/off, polish model, the API key's environment variable name and the polish prompt, edited on the Voice input settings page.
