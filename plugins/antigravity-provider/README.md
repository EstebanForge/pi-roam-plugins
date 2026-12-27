# Antigravity

Gemini and Claude models in Pi Roam through the `agy` CLI (`agy acp`), using that command's own Google sign-in.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-antigravity-provider
```

## How it works

- `agy acp` runs as a streaming model backend. The session's tools are served to `agy` over a loopback MCP server (`acp/bridge.ts`), passed in `session/new`'s `mcpServers`.
- When `agy` calls a tool, the stream ends with a `toolCall` block and `stopReason: "toolUse"`. Pi Roam runs the tool and calls the provider again with the `toolResult`, which answers the parked MCP call and lets `agy` continue. Parallel tool calls are batched into one turn.
- Only `agy`'s MCP bridge tool (`call_mcp_tool`) is permitted; its native file and shell tools are refused, so every action goes through Pi Roam's tools and approval gates.
- Plain chat and compaction calls without tools use a text-only path that flattens the transcript into one prompt.
- A transient failure to load `agy`'s model catalog is retried on a fresh session instead of being returned as an answer.
- Image input is not yet forwarded; models advertise `input: ["text"]`.
- Context window sizes (`200k` Claude / `1M` Gemini) and `0` cost rates are defaults. When ACP omits token usage counters, client-side estimates are used.

## Set it up

1. Install this plugin on the machine running Pi Roam (see Install above).

   (Or install the entire monorepo from git with `pi-roam plugin install git:github.com/EstebanForge/pi-roam-plugins`.)

2. Ensure `agy` is installed on that machine and signed in by running `agy` in a terminal once.
3. In Pi Roam, open Settings for the place whose sessions should use it, choose **New here**, then **Antigravity**.

## Development

```sh
npm run check
npm test
```

Tests run against `test/fake-agy.mjs` and need no login or network access.

## Tool permissions

Pi Roam's tools reach agy through the loopback MCP server named `pi_roam` passed at `session/new`; every native agy tool is refused. agy's permission requests for its `call_mcp_tool` bridge are allowed by name: if agy also loads its own MCP configuration (servers other than `pi_roam`), those calls would pass this check too. Keep agy's own MCP configuration empty when running it through this provider.

