# Changelog

## [Unreleased]

### Fixed

- a refused native tool call now selects agy's reject option instead of ACP cancelled (which cancelled the whole cascade and ended the turn with only thoughts), and a stop with no text and no tool call is reported as an error instead of a silent empty answer.

### Fixed

- lastUserText joins consecutive trailing user messages, so an injected block (agentmemory recall) never hides the user's prompt on continuation turns.

### Fixed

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
