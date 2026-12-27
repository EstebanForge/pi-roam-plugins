# Changelog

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
