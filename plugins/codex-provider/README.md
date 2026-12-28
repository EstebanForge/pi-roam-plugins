# Codex

Codex as a model provider of Pi Roam: requests go through the Codex ACP adapter (`@agentclientprotocol/codex-acp`) and the machine's Codex login.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-codex-provider
```

## How it works

- The adapter is launched over ACP (stdio JSON-RPC). It is resolved from `CODEX_ACP_BIN` when set, else `codex-acp` on PATH, else `npx -y --package @agentclientprotocol/codex-acp@2.18.0 -- codex-acp` (cached after the first run).
- Models and reasoning levels come from the adapter's `session/new` config options (`model` and `reasoning_effort`); the models page lists them and **Refresh** re-reads them.
- Pi Roam's tools reach Codex through the loopback MCP server named `pi_roam`; tool calls park until Pi Roam returns their results. Codex starts in `read-only` mode (`INITIAL_AGENT_MODE`, overridable in the environment) so its own shell and file tools cannot write around Pi Roam's approval gates, and every native tool permission request is refused.
- The shared ACP client, bridge and streams come from `@estebanforge/pi-roam-acp-core`.
