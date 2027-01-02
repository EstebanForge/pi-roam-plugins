# Changelog

## [0.1.14] - 2027-01-01

### Fixed

- Require `@estebanforge/pi-roam-acp-core` `^0.5.1` so session replacement no longer deletes the adapter's working folder during startup (`ENOENT: uv_cwd`).

## [0.1.13] - 2027-01-01

### Added

- Models declare image input (`input: ["text", "image"]`): every discovered model is multimodal, so Pi Roam sends images to it instead of omitting them.

## [0.1.12] - 2026-12-31

### Added

- Models expose the adapter's flattened-prompt byte budget (`compat.promptBudgetBytes`) so observational memory sizes its observer prompts to fit.

## [0.1.11] - 2026-12-31

### Added

- Personal sign-in answers only sessions where nobody but an owner can write; other sessions are refused with a note in the chat.
- Models carry Google's list prices from pi.dev's model list where ids or names match, refreshed every four hours and cached.
- Sessions resume after a restart where the agy adapter supports ACP `session/resume`; otherwise the whole transcript is sent again.

### Changed

- Requires `@estebanforge/pi-roam-acp-core` ^0.3.0.

## [0.1.10] - 2026-12-30

### Changed

- the model-provider facet and worker wiring now come from the shared ACP provider facet (`@estebanforge/pi-roam-acp-core/provider-server`, `/provider-worker`, `/provider-row`); the plugin keeps its adapter, discovery, model mapping, shell-variable followers and wording. Requires `@estebanforge/pi-roam-acp-core` ^0.2.0.

## [0.1.9] - 2026-12-29

### Fixed

- fresh-session prompts are capped at 160,000 UTF-8 bytes (`promptBudgetBytes`), below agy's 192,000-byte head-only cut, and the current user message is pinned last (shared `acp-core` fix). A 544k-byte transcript made agy drop the current message and answer the previous topic.
- live sessions stay warm across turns when a transient agentmemory recall block shifts message indexes (shared `acp-core` fix).

## [0.1.8] - 2026-12-28

### Fixed

- a mid-conversation model switch back to this provider reopens the ACP session with the full transcript, so the model sees the turns another provider answered in between (shared `acp-core` fix).

## [0.1.7] - 2026-12-27

### Changed

- the README notes that the MCP bridge allowlist checks the `call_mcp_tool` name, so agy's own MCP configuration should stay empty.
- the thinking-level type is declared locally (no runtime change).
- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.


## [0.1.6] - 2026-12-27

### Changed

- the agy model grammar (tier order, tier suffix split, effort-capable families, hidden-family filter) comes from the shared `@estebanforge/pi-roam-agy-models` package, shared with ask-peer.

## [0.1.5] - 2026-12-27

### Changed

- the ACP client, loopback MCP bridge, text-only and bridged streams, tool parking and steering, empty-answer continuation, transient retry, usage and session lifecycle now come from the shared `@estebanforge/pi-roam-acp-core` package; this plugin keeps only its provider adapter (binary spawn, model and effort options, permission policy, wording) and its discovery.

## [0.1.4] - 2026-12-27

### Fixed

- steering cancels the in-flight turn and waits for it to settle before sending the new prompt, and late calls of a superseded turn are refused instead of parked.
- the transient catalog retry pauses abort-aware, rechecks abort at the loop top, clears the failed attempt's streamed blocks, and closes the session when retries are exhausted; `applySessionOptions` keeps the previous options on an empty option list.
- parked tool calls are tracked per session: a call already emitted is not emitted again, a late call that arrived after the parallel window is parked in its own turn, and only emitted calls whose result never arrived are rejected so the agent can recover.
- a new user message after tool results steers the run: the in-flight turn is cancelled and the new message is sent.
- a failed session open cleans up its session record, closes the adapter and removes the temp folder, and a rejected prompt closes the session instead of leaving a stale one.
- model and thought level options are applied through the shared helper that re-reads the config options after the model change, so a model without thought levels no longer fails with an internal error.

## [0.1.3] - 2026-12-26

### Fixed

- a turn that ends with only thoughts and no answer (for example after agy refuses a native tool and cancels its cascade) is now continued in the same session with a corrective prompt (up to twice) instead of failing the run with "Antigravity ended the turn without an answer". Usage sums across the prompts of one stream call, the native-tool refusal record is per prompt, and the transient model-catalog error keeps its own retry budget and is reported (not nudged) when it persists.

## [0.1.2] - 2026-12-25

### Fixed

- a refused native tool call now selects agy's reject option instead of ACP cancelled (which cancelled the whole cascade and ended the turn with only thoughts), and a stop with no text and no tool call is reported as an error instead of a silent empty answer.
- lastUserText joins consecutive trailing user messages, so an injected block (agentmemory recall) never hides the user's prompt on continuation turns.
- agy children run without SSH_CONNECTION, SSH_CLIENT and SSH_TTY: agy treated the SSH-started server as headless, switched to empty file-based token storage and reported logged out despite the desktop keyring login.

## [0.1.1] - 2026-12-24

### Fixed

- Server and worker use the plugin APIs the runtime provides: the `serve` callback signature, the document read, the ordered model rows and the lazy environment read.
- Models appear and are selectable; the provider serves the session's tools over a loopback MCP server and parks each tool call as a `toolUse` turn, returning the tool result on the next stream call.
- A transient model-catalog failure is retried on a fresh session instead of being returned as an answer.

## [0.1.0]

- Initial `estebanforge.antigravity` model provider plugin using `agy acp`.
- Discovers models from `agy models`, collapses effort-capable families (`gemini-*`, `claude-*`), and maps reasoning levels to `thought_level`.
- Keeps `mcpServers` and `onPermission` extension hooks in `acp/client.ts` for future MCP bridge parity.
- Includes `test/fake-agy.mjs` and unit/integration tests with no network or login required.
