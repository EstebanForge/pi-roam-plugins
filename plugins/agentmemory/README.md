# Agent Memory

Cross-session memory for Pi Roam through the agentmemory REST API, ported from `@estebanforge/pi-agentmemory` (the Pi coding-agent extension). No MCP server in the loop: the plugin talks directly to the agentmemory server (`AGENTMEMORY_URL`, default `http://localhost:3111`; `AGENTMEMORY_SECRET` for the bearer token).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-agentmemory
```

## Tools

- `memory_health`: check whether the server is reachable and healthy.
- `memory_search(query, limit?)`: search past decisions, preferences, bugs and workflows (full narratives, 1-10 results, default 5).
- `memory_save(content, type?)`: save a durable fact, convention, workflow, preference or bug fix (default type `fact`).
- `memory_delete(id, kind, observationIds?, reason?)`: delete a memory, a whole session or specific observations. Destructive: the call raises a Pi Roam approval request on a card and parks until a person approves or declines; a decline blocks the call. `kind=observations` requires `observationIds` and aborts before any deletion without them. The engine's `forget` result is reported with the removed record count.

## Hooks

- Recall: before each request whose last message is a user message, the plugin runs `search` for that message (up to the recall limit) and inserts the hits as a user message starting with `Relevant long-term memory from agentmemory:` right before the user message. A request ending in tool results, a repeated recall block or an empty prompt is skipped.
- Observe: after a run answers, the user prompt (up to 500 chars) and the final assistant text (up to 4000 chars) are posted to `observe` with the conversation id and the session's working folder. Failed posts queue in memory (cap 50, oldest dropped) and flush oldest-first on the next successful call.
- Prompt guidance: an `agentmemory` prompt section carries the tool guidance.

## Settings

A native Pi Roam settings thing (`Agent memory`, seeded at the Root workspace, `override`):

| Setting | Default | Effect |
| --- | --- | --- |
| `autostart` | `false` | Start a local server when it is down and the address is loopback (CLI if installed, else npx when `npxFallback`). A remote address is never started or installed. |
| `npxFallback` | `true` | When the CLI is not on PATH, start it with `npx -y @agentmemory/agentmemory@latest`. |
| `autoRecall` | `true` | Automatic recall before requests. |
| `recallLimit` | `5` | How many memories automatic recall injects (1-10). |
| `observe` | `true` | Post each answered run back as an observation. |

## Security

`lib/security.ts` warns once when `AGENTMEMORY_SECRET` is sent over plain HTTP to a non-loopback host, and throws when `AGENTMEMORY_REQUIRE_HTTPS=1`.

## Not carried from the pi extension

The footer status chip, the background health watchdog, the `/agentmemory` command, settings modal and Pi flags (`~/.pi/agent/pi-agentmemory.json`), and the TUI confirmation dialog (replaced by the approval request).

## Development

```sh
npm run check
npm test
```
