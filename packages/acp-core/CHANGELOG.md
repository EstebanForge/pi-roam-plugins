# Changelog

## [0.2.0] - 2026-12-30

### Added

- `@estebanforge/pi-roam-acp-core/provider-server`, `./provider-worker` and `./provider-row`: the shared model-provider facet (`defineAcpProviderFacet`), the worker wiring (`defineAcpProviderWorker`) and `withDiscoveredRow` / `discoveredRow`, split so server facets import only server modules and worker facets only worker modules. The Claude, Codex and Antigravity provider plugins now supply only their adapter, discovery, model mapping and wording; their duplicated server facets and worker facets are gone.

## [0.1.4] - 2026-12-29

### Fixed

- fresh ACP session prompts are capped in UTF-8 bytes (default 160,000; an adapter may override it with `promptBudgetBytes`) and the tools note is reserved inside that budget. agy silently cuts prompts above 192,000 bytes from the tail (live case: a 544k-byte prompt lost the current user message and the tools note, so the model answered the previous topic). History is kept newest-first with per-message caps (8,000 bytes for tool results, 20,000 for assistant/user turns); the last user message and the current run's tool results stay pinned (newest results first, 40,000-byte cap, omission marker when older results are dropped); an oversized current message is clipped from the middle keeping its tail; an omitted-history marker appears when older turns are dropped. Live-session turns are clipped to the same budget, so an oversized paste cannot be cut by the provider either.
- a live ACP session no longer reopens on every turn when a transient injected user block (agentmemory recall) shifts message indexes: `transcriptDiverged` now finds the last sent message by its timestamp instead of its index, so the session stays warm and later turns send only the new user message. Rewinds, compactions and foreign-model answers still reopen it.

## [0.1.3] - 2026-12-28

### Fixed

- A live session (including one parked on a tool call) is reopened with the full transcript when another provider's assistant message appears in the transcript since its last prompt: a mid-conversation model switch away and back no longer resumes the stale session with only the new user message (which made the model miss everything the other model said).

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
