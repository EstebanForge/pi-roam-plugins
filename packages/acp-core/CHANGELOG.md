# Changelog

## [0.1.2] - 2026-12-27

### Fixed

- A refused native tool is marked from the permission outcome (`permissionAllowed`), not the tool name: providers whose native permission requests carry no name (Codex) now get the native-tool nudge.
- A native refusal that cancels the provider's turn (`stopReason: cancelled`, Codex's only reject option) is continued with the same-session corrective nudge instead of ending the stream as aborted.
- `mapStopReason` takes the provider name, so refusal and unknown-stop-reason errors no longer say "Antigravity" for other providers.

## [0.1.1] - 2026-12-27

### Fixed

- a model or effort change on a live session is reapplied (was ignored after the session opened); a transcript rewind or compaction reopens the session with the full transcript; a completed turn arms the parked-session TTL; tool-call ids come from `randomUUID` (no worker-local counter collisions).
- null update events are guarded and mapped stop reasons exclude `pending`.

### Added

- Type declarations are emitted beside the built JS (`tsconfig.build.json`) and `npm run typecheck` runs in `check`.

## [0.1.0] - 2026-12-27

### Added

- Initial `@estebanforge/pi-roam-acp-core` package: `createAcpProvider(adapter)` with the ACP client, the loopback MCP tool bridge, the text-only and bridged streams, tool parking and steering, the empty-answer continuation, the optional transient startup retry, usage summing, config-option application, redaction and event mapping.
