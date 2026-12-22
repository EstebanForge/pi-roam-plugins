# Changelog

## [0.1.0]

- Initial `estebanforge.antigravity` model provider plugin using `agy acp`.
- Discovers models from `agy models`, collapses effort-capable families (`gemini-*`, `claude-*`), and maps reasoning levels to `thought_level`.
- Keeps `mcpServers` and `onPermission` extension hooks in `acp/client.ts` for future MCP bridge parity.
- Includes `test/fake-agy.mjs` and unit/integration tests with no network or login required.
