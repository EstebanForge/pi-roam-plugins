# Changelog

## [Unreleased]

### Fixed

- ask_antigravity runs agy without the SSH session variables, so agy uses the keyring login instead of empty file-based token storage.

### Fixed

- resumed Codex runs keep the requested sandbox (-c sandbox_mode); unknown mode, sandbox, thinking and reasoning values are rejected; relative cwd resolves against the session folder; antigravity skipPermissions is configurable; a signal-killed child counts as a failure.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.askpeer` plugin, ported from `@estebanforge/pi-ask-claude`, `pi-ask-codex`, `pi-ask-antigravity` and `pi-ask-shared`: `ask_claude`, `ask_codex` and `ask_antigravity` tools that run the peer CLI in the session's working folder and return its final answer with the session/conversation id, tokens and duration.
