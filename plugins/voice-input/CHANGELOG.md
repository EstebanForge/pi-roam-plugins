# Changelog

## [0.1.0] - 2026-12-27

### Added

- Initial `estebanforge.voiceinput` plugin, ported from pi-couch's dictation stack: a mic button beside Send in the composer (the transcript's `controls` slot), a status chip under the composer frame (`below` slot), recording through MediaRecorder with the clip resampled to 16 kHz mono s16 WAV, transcription through the local Parakeet v3 sidecar (`POST /transcribe`), an optional transcript polish pass (Gemini text cleanup, off by default), and the browser's Web Speech recognizer as the fallback when no sidecar is configured.
- Routes authenticate with the page's sign-in token as a bearer header (the 401 fix for the phone shell and any browser without a cookie); every route names the composer's workspace (the transcribe request too, fixing its 400).
- Settings as a Pi Roam settings thing (`estebanforge.voiceinput.settings`), seeded in Pi and overridable per place: sidecar address, polish on/off, polish model, the API key's environment variable name and the polish prompt, edited on the Voice input settings page.
