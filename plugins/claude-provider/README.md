# Claude

Claude models in Pi Roam through Claude Code's ACP adapter (`@agentclientprotocol/claude-agent-acp`), using your Claude Code login (Claude subscription quota). Same shape as the Antigravity plugin.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-claude-provider
```

## How it works

- The adapter is launched over ACP (stdio JSON-RPC). It is resolved from `CLAUDE_AGENT_ACP_BIN` when set, else `claude-agent-acp` on PATH, else `npx -y --package @agentclientprotocol/claude-agent-acp@0.120.1 -- claude-agent-acp` (cached after the first run).
- Models and effort levels come from the adapter's `session/new` config options (`model` and `effort`), checked periodically and on Refresh. Models: Sonnet 5, Opus 5 (1M), Haiku 4.5, Fable 5.1 (1M, needs usage credits), as the adapter lists them. Context windows: 1M for `[1m]` models, 200k otherwise. Cost is 0 (subscription).
- The session's tools are served to Claude over a loopback MCP server (`acp/bridge.ts`), passed in `session/new`'s `mcpServers`. When Claude calls a tool, the stream ends with a `toolCall` block and `stopReason: "toolUse"`; Pi Roam runs the tool and calls the provider again with the `toolResult`, which answers the parked MCP call and lets Claude continue.
- Only the bridged MCP tools (`mcp__pi_roam__*`) are permitted. Claude's own native file and shell tools are refused, so every action goes through Pi Roam's tools and approval gates.
- Thinking levels map to the adapter's `effort` option (low, medium, high, xhigh, max).
- Plain chat and compaction calls without tools use a text-only path that flattens the transcript into one prompt.
- Only sessions where nobody but an owner of this Pi can write are answered with your Claude plan; other sessions are refused with a note in the chat.
- Models carry Anthropic's list prices from pi.dev's model list (refreshed every four hours). A plan isn't billed for them, but they count toward its limits; when a limit is reached the chat says which window it is and when it ends.
- The Claude Code session is resumed after a Stop or a restart of Pi (`session/resume`) instead of sending the whole transcript again, so its prompt cache stays warm; when it can't be resumed, the conversation is sent anew.

## Set it up

1. Install this plugin on the machine running Pi Roam (see Install above).

2. Sign in to Claude Code on that machine if you have not: run `claude` in a terminal once (or `claude auth login`).
3. In Pi Roam, open Settings for the place whose sessions should use it, choose **New here**, then **Claude**. Pick a Claude model in the session's model picker.

## Development

```sh
npm run check
npm test
```
