# Changelog

## [0.5.1] - 2027-01-01

### Fixed

- Session replacement no longer deletes the adapter's working folder during startup (`ENOENT: uv_cwd`).

## [0.5.0] - 2027-01-01

### Added

- Image prompt blocks travel beside the text prompt: `AcpClient.prompt` accepts text and image blocks, and drops images when the agent did not advertise `agentCapabilities.promptCapabilities.image` in its `initialize` answer (`acceptsImages`).
- `userImages` and `currentInputImages` collect image blocks from user messages; image blocks read as `[image]` in the flattened text, so an image-only user message is its own turn instead of falling back to an older prompt.
- Both streams send the current input's images on a fresh session and only the new turn's images on a live or resumed session; nudges, compaction prompts and folded steps send none. A prompt with images that fails forgets the saved session, so a rejected image is not resent on the next turn. Base64 image data stays out of the prompt byte budget.
- History images are not resent: after a rewind, compaction, model switch or restart they read as `[image]` in the flattened text, as do image-only tool results in a fresh session.

## [0.4.0] - 2026-12-31

### Added

- Compaction prompts larger than the budget are folded instead of clipped (`compaction-fold.ts`): a `<conversation>…</conversation>` request is split into ordered parts and each step re-sends the earlier summary (as pi-durable's compaction entry writes it), the next part and the same summarization instructions; only the last step streams, and usage is summed across steps. A prompt that fits, or any other oversized message, keeps the single call.
- `compactionPromptBudget` on the adapter and `windowPromptBudgetBytes` (in `./prompt-budget`, no worker imports): a compaction budget sized from the model's context window and capped at the largest prompt the adapter probed its CLI to accept (Claude, Codex). `buildPromptTextDetailed` reports whether a prompt had to be clipped; `currentInputText`, `currentSystemPromptText`, `prefixByBytes` and `byteLength` are exported for the same planning.
- Fold details: parts split at message labels (`[User]: `, `[Assistant]: `, `[Tool result]: `) and a part that begins inside a message is labelled as a continuation; a step that does not stop cleanly (`length`, `error`, `aborted`) ends the fold so a truncated middle summary can never become the final one; a transient failure retries that step once in place; usage already paid for survives a later step's failure; a compaction prompt that fits is sent as the exact flattened text the planner measured.

### Fixed

- Both streams read `usage_update.used` and report it as the assistant message's `totalTokens` (the context size compaction measures), on parked tool turns and final answers alike; the billing counters stay the adapter's own usage.
- The text-only path (plain chat, compaction, observational memory) now applies the adapter's transient startup retry and empty-answer nudge, holding transient text out of the answer stream, and spawns the adapter with the process environment when no explicit env is given (so `CLAUDE_AGENT_ACP_BIN` / `CODEX_ACP_BIN` and PATH binaries resolve in both streams).
- Each model carries the adapter's flattened-prompt byte cap in `compat.promptBudgetBytes` (`promptBudgetBytes` on the shared provider facet) so callers can size their own prompts.

## [0.3.0] - 2026-12-31

### Added

- Personal sign-ins answer only sessions where nobody but an owner of this Pi can write: `owner.ts` (`ownersAlone`) backs the shared provider facet's `authorize` check, which refuses a session worker's request otherwise with the plugin's `messages.othersHere` wording. Applies to Claude, Antigravity and Codex alike.
- Bridged ACP sessions are remembered across worker restarts in the worker's private directory (`stateDir` in the stream options): a finished turn is saved with the adapter's session id, its folder and the transcript position, and the next call resumes it with ACP `session/resume` (`AcpClient.resumeSession`) sending only the new user message. Falls back to a fresh session with the whole transcript when the adapter can't resume it, the transcript was rewound or compacted, or another provider answered in between. Records older than a week are pruned; Stop and session cleanup forget them.
- List prices for discovered models: `catalog` on the shared provider facet (pi.dev's provider id), `matchListed` (by id, else by name: "Opus 5.6" is "claude-opus-5-6") and `withListedCost`; the list is cached in the server's cache directory for four hours, with the bundled provider list as fallback. Costs are now Anthropic's/OpenAI's/Google's list prices rather than zero.
- Reached limits are readable: a prompt error `-32003` or `errorKind: "rate_limit"` becomes `AcpQuotaError` carrying the window and reset time; `quotaMessage` and the adapter's optional `rateLimitText` word it for the chat; `quota/status_update` snapshots are kept on `AcpClient.quota()`.
- `JsonRpcError` keeps a peer error's `code` and `data`.

### Changed

- `AcpProviderFacetOptions.messages.othersHere` is required, and the Claude, Antigravity and Codex plugins pass it. `AcpProviderFacetOptions.catalog` is optional.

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
