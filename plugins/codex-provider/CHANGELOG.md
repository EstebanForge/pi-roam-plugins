# Changelog

## [0.1.8] - 2027-01-01

### Fixed

- Require `@estebanforge/pi-roam-acp-core` `^0.5.1` so session replacement no longer deletes the adapter's working folder during startup (`ENOENT: uv_cwd`).

## [0.1.7] - 2027-01-01

### Added

- Models declare image input (`input: ["text", "image"]`): every discovered model is multimodal, so Pi Roam sends images to it instead of omitting them.

## [0.1.6] - 2026-12-31

### Added

- Models expose the adapter's flattened-prompt byte budget (`compat.promptBudgetBytes`) so observational memory sizes its observer prompts to fit.
- Compaction prompts are sized from the model's context window (`compactionPromptBudget`, 3 bytes/token, capped at 900 KB): probed on gpt-6-luna, a 900 KB prompt was answered intact (175k tokens of a 272k window), so a large compaction prompt is folded at the window budget instead of the 300 KB default.

## [0.1.5] - 2026-12-31

### Added

- Personal sign-in answers only sessions where nobody but an owner can write; other sessions are refused with a note in the chat.
- Models carry OpenAI's list prices from pi.dev's model list where ids or names match, refreshed every four hours and cached.
- Sessions resume after a restart where the Codex adapter supports ACP `session/resume`; otherwise the whole transcript is sent again.

### Changed

- Requires `@estebanforge/pi-roam-acp-core` ^0.3.0.

## [0.1.4] - 2026-12-30

### Changed

- the model-provider facet and worker wiring now come from the shared ACP provider facet (`@estebanforge/pi-roam-acp-core/provider-server`, `/provider-worker`, `/provider-row`); the plugin keeps its adapter, discovery, model mapping and wording. Requires `@estebanforge/pi-roam-acp-core` ^0.2.0.

## [0.1.3] - 2026-12-29

### Fixed

- fresh-session prompts are capped at 300,000 UTF-8 bytes (`promptBudgetBytes`) with the current user message pinned last, and live-session turns are clipped to the same budget (shared `acp-core` fix).
- live sessions stay warm across turns when a transient agentmemory recall block shifts message indexes (shared `acp-core` fix).

## [0.1.2] - 2026-12-28

### Fixed

- a mid-conversation model switch back to this provider reopens the ACP session with the full transcript, so the model sees the turns another provider answered in between (shared `acp-core` fix).

## [0.1.1] - 2026-12-27

### Fixed

- Codex now runs in an isolated `CODEX_HOME` (`~/.cache/pi-roam/codex-provider/home`) that holds only an `auth.json` symlink to the machine's Codex login, so the user's `rules/default.rules` allow list, hooks, MCP servers (context7), plugins, skills and config never reach provider sessions; a login refreshed by Codex is copied back to `~/.codex/auth.json` and re-linked.
- Read-only mode is forced (an inherited `INITIAL_AGENT_MODE` can no longer fail open into workspace-write or full access); the native shell and exec tools, image view, browser use and apps are disabled through `CODEX_CONFIG`, and web search is disabled.
- MCP tool approvals allow only once (never `allow_session`/`allow_always`); native permission refusals are recognized from the outcome rather than the tool name, and a refusal that cancels the Codex turn is continued with a corrective nudge instead of ending the stream as aborted.
- `xhigh` and `max` are offered in the model's thinking levels through `thinkingLevelMap`; unsupported levels are hidden.
- The adapter check only reports `loggedOut` for real auth errors, the authorize message says `codex login`, and the auth source is `Codex`.

## [0.1.0] - 2026-12-27

### Added

- Initial `estebanforge.codexprovider` plugin: Codex models through the Codex ACP adapter (`@agentclientprotocol/codex-acp`), with model and reasoning-effort discovery, the Pi Roam MCP tool bridge, read-only default mode, and the shared ACP core.
