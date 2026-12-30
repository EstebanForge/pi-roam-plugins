# Changelog

## [0.1.5] - 2026-12-30

### Changed

- `ask_antigravity`'s description and `model` parameter text no longer name model lines; they point at `agy models` and the default (`gemini-helium`, medium). The retired family aliases (`flash`, `pro`, `gemini`) no longer resolve: `pro` matched `gemini-pro-orchestrator*` by substring and `flash`/`gemini` failed upstream; exact slugs, base slugs and the `sonnet`/`opus` aliases still resolve. [tools.ts](tools.ts), [lib/peers/antigravity.ts](lib/peers/antigravity.ts), [README.md](README.md).

## [0.1.4] - 2026-12-30

### Changed

- the session-folder lookup comes from the shared session core (`@estebanforge/pi-roam-session-core`); a remote session is refused with the same wording.

## [0.1.3] - 2026-12-27

### Fixed

- child processes receive the caller's environment, so the agy SSH-variable stripping takes effect.
- `ask_antigravity` passes the mode and digest to `buildFinalPrompt`.
- the README states the peers' permissive default permissions and that they do not pass through Pi Roam's approval gates.
- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.


## [0.1.2] - 2026-12-27

### Changed

- the agy model grammar (tier order, tier suffix split, effort-capable families, hidden-family filter, thinking-level mapping, nearest-tier clamping) comes from the shared `@estebanforge/pi-roam-agy-models` package, shared with antigravity-provider.

## [0.1.1] - 2026-12-25

### Fixed

- ask_antigravity runs agy without the SSH session variables, so agy uses the keyring login instead of empty file-based token storage.
- resumed Codex runs keep the requested sandbox (-c sandbox_mode); unknown mode, sandbox, thinking and reasoning values are rejected; relative cwd resolves against the session folder; antigravity skipPermissions is configurable; a signal-killed child counts as a failure.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.askpeer` plugin, ported from `@estebanforge/pi-ask-claude`, `pi-ask-codex`, `pi-ask-antigravity` and `pi-ask-shared`: `ask_claude`, `ask_codex` and `ask_antigravity` tools that run the peer CLI in the session's working folder and return its final answer with the session/conversation id, tokens and duration.
