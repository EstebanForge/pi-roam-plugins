# Codex

Codex as a model provider of Pi Roam: requests go through the Codex ACP adapter (`@agentclientprotocol/codex-acp`) and the machine's Codex login.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-codex-provider
```

## How it works

- The adapter is launched over ACP (stdio JSON-RPC). It is resolved from `CODEX_ACP_BIN` when set, else `codex-acp` on PATH, else `npx -y --package @agentclientprotocol/codex-acp@2.18.0 -- codex-acp` (cached after the first run; the first run downloads the adapter and can exceed the 20 s check timeout, so the status may show `Could not check Codex` once and refresh after the 5-minute retry or **Refresh**).
- Models and reasoning levels come from the adapter's `session/new` config options (`model` and `reasoning_effort`); the models page lists them and **Refresh** re-reads them.
- Pi Roam's tools reach Codex through the loopback MCP server named `pi_roam`; tool calls park until Pi Roam returns their results.
- Codex runs in an isolated `CODEX_HOME` (`~/.cache/pi-roam/codex-provider/home`): only an `auth.json` symlink to the machine's Codex login is there, so your `~/.codex` rules, hooks, MCP servers, plugins, skills and config are not loaded. Codex always starts in `read-only` mode (an inherited `INITIAL_AGENT_MODE` is ignored), and its native shell/exec tools, image view, browser use, apps and web search are disabled through `CODEX_CONFIG`. The native edit tool remains listed, but its permission request is refused and the turn is nudged to use the `pi_roam` MCP tools.
- Permission requests marked `_meta.is_mcp_tool_approval` (the MCP bridge) are answered with `allow_once` only; every other permission request picks a reject option when offered, else cancels. No approval is persisted for the session.
- The shared ACP client, bridge and streams come from `@estebanforge/pi-roam-acp-core`.
