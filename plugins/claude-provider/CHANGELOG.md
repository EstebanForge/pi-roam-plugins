# Changelog

## [0.1.13] - 2027-01-01

### Fixed

- Require `@estebanforge/pi-roam-acp-core` `^0.5.1` so session replacement no longer deletes the adapter's working folder during startup (`ENOENT: uv_cwd`).

## [0.1.12] - 2027-01-01

### Added

- Models declare image input (`input: ["text", "image"]`): every discovered model is multimodal, so Pi Roam sends images to it instead of omitting them.

## [0.1.11] - 2026-12-31

### Added

- Models expose the adapter's flattened-prompt byte budget (`compat.promptBudgetBytes`) so observational memory sizes its observer prompts to fit.
- Compaction prompts are sized from the model's context window (`compactionPromptBudget`, 2 bytes/token, capped at 550 KB): probed on haiku, a 550 KB prompt was answered intact (198.6k tokens of a 200k window), so a large compaction prompt is folded at the window budget instead of the 300 KB default.

## [0.1.10] - 2026-12-31

### Added

- Personal sign-in answers only sessions where nobody but an owner can write; other sessions are refused with a note in the chat.
- Models carry Anthropic's list prices from pi.dev's model list (not billed on a plan, but they count toward its limits), refreshed every four hours and cached.
- A reached Claude plan limit says which window it is (5-hour, weekly, weekly Opus or weekly Sonnet) and when it ends.
- The Claude Code session is resumed after a Stop or a restart of Pi instead of sending the whole transcript again, keeping its prompt cache warm; falls back to a new session when it can't be resumed.

### Changed

- Requires `@estebanforge/pi-roam-acp-core` ^0.3.0.

## [0.1.9] - 2026-12-30

### Changed

- the model-provider facet and worker wiring now come from the shared ACP provider facet (`@estebanforge/pi-roam-acp-core/provider-server`, `/provider-worker`, `/provider-row`); the plugin keeps its adapter, discovery, model mapping and wording. Requires `@estebanforge/pi-roam-acp-core` ^0.2.0.

## [0.1.8] - 2026-12-29

### Fixed

- fresh-session prompts are capped at 300,000 UTF-8 bytes (`promptBudgetBytes`) with the current user message pinned last, and live-session turns are clipped to the same budget (shared `acp-core` fix).
- live sessions stay warm across turns when a transient agentmemory recall block shifts message indexes (shared `acp-core` fix).

## [0.1.7] - 2026-12-28

### Fixed

- a mid-conversation model switch back to this provider reopens the ACP session with the full transcript, so the model sees the turns another provider answered in between (shared `acp-core` fix).

## [0.1.6] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.5] - 2026-12-27

### Changed

- the ACP client, loopback MCP bridge, text-only and bridged streams, tool parking and steering, empty-answer continuation, transient retry, usage and session lifecycle now come from the shared `@estebanforge/pi-roam-acp-core` package; this plugin keeps only its provider adapter (binary spawn, model and effort options, permission policy, wording) and its discovery.

## [0.1.4] - 2026-12-27

### Fixed

- steering cancels the in-flight turn and waits for it to settle before sending the new prompt (the void `cancel()` was also awaited with `.catch`, which threw), and late calls of a superseded turn are refused instead of parked.
- `applySessionOptions` keeps the previous options when the adapter answers with an empty option list.
- a prompt that ends with only thoughts and no answer (for example after a refused native tool cancels the agent's cascade) is now continued in the same session with a corrective prompt, up to twice, instead of returning an empty answer; only then does it fail with "Claude ended the turn without an answer".
- a refused native tool call now selects the adapter's reject option when one is offered instead of ACP cancelled, and the refusal is recorded per prompt to pick the right corrective prompt.
- usage adds up across the prompts of one stream call, and the estimate buffers reset per prompt.

## [0.1.3] - 2026-12-27

### Fixed

- the Claude ACP adapter is pinned to 0.120.1 (from 0.76.0), whose model list carries the current models (Opus 5.6, Sonnet 5.6, Fable 5.2, Haiku 5.5) instead of the old 5.0/4.5 set.
- session setup no longer fails with `session/set_config_option: Internal error (-32603)` when the chosen model has no effort option (Haiku): the adapter's config options are re-read after the model change and `effort` is set only when the model still offers it.

## [0.1.2] - 2026-12-25

### Fixed

- lastUserText joins consecutive trailing user messages, so an injected block (agentmemory recall) never hides the user's prompt on continuation turns.

## [0.1.1] - 2026-12-24

### Fixed

- session/new now disables Claude's built-in tools and user/project/local settings (only the Pi Roam MCP bridge is offered); failed sessions are closed on error, abort and prompt failure; steering messages after tool results are sent; late parallel tool calls are parked instead of rejected; the copied Antigravity transient retry is gone.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.claude` model provider plugin using the Claude Code ACP adapter (`claude-agent-acp`) and the machine's Claude Code login.
- Discovers models and effort levels from the adapter's config options; maps Pi Roam thinking levels to effort; 1M context for `[1m]` models.
- Bridges the session's tools over MCP with a parked `toolUse` round trip; only `mcp__pi_roam__*` tools are permitted.
