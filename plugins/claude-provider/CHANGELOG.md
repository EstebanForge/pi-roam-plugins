# Changelog

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.claude` model provider plugin using the Claude Code ACP adapter (`claude-agent-acp`) and the machine's Claude Code login.
- Discovers models and effort levels from the adapter's config options; maps Pi Roam thinking levels to effort; 1M context for `[1m]` models.
- Bridges the session's tools over MCP with a parked `toolUse` round trip; only `mcp__pi_roam__*` tools are permitted.
