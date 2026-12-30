# Ask Peer

Delegates a self-contained task to another agent CLI, ported from the `@estebanforge/pi-ask-*` extensions to Pi Roam.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-ask-peer
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/ask-peer
```

## Tools

- `ask_claude`: runs `claude -p --output-format stream-json` (Claude Code). Parameters: `prompt`, `cwd`, `model` (alias `sonnet`, `opus`, `haiku`, `fable` or full id), `mode` (`full` default, `read`, `none`), `thinking` (`default`, `low`, `medium`, `high`, `xhigh`), `sessionId` (continue a Claude session), `timeoutMinutes`, `systemPrompt`, `appendSystemPrompt`.
- `ask_codex`: runs `codex exec --json`. Parameters: `prompt`, `cwd`, `model`, `reasoningEffort` (`low`..`ultra`), `sandbox` (`danger-full-access` default, `workspace-write`, `read-only`), `sessionId` (continue a Codex session), `timeoutMinutes`.
- `ask_antigravity`: runs `agy ... -p` (Antigravity). Parameters: `prompt`, `cwd`, `model` (exact agy slug or base slug from `agy models`, or short alias `sonnet`, `opus`; default `gemini-helium` at `medium`), `thinking` (`low`..`xhigh`), `conversationId` (continue a conversation), `timeoutMinutes`.

Each runs the peer in the session's working folder on the machine Pi Roam's server runs on (a session on another machine is refused), with the peer's own tool loop. The result is the final answer plus a footer with the session or conversation id (for follow-ups), model, thinking, duration, cost and tokens. The peer gets a `[TIME BUDGET]` notice matching the timeout.

Binaries: `claude`, `codex`, `agy` on PATH, or `CLAUDE_BIN`, `CODEX_BIN`, `AGY_BIN`. Extra arguments: `CLAUDE_EXTRA_ARGS`, `CODEX_EXTRA_ARGS`, `AGY_EXTRA_ARGS` (shell-like split).

## Configuration

Optional `~/.config/pi/ask.json` (`$XDG_CONFIG_HOME/pi/ask.json`) overrides the defaults:

```json
{
  "claude": { "defaultModel": "sonnet", "defaultEffort": "default", "defaultMode": "full", "allowFullMode": true, "timeoutMinutes": 30 },
  "codex": { "defaultModel": "default", "defaultReasoning": "medium", "defaultSandbox": "danger-full-access", "timeoutMinutes": 30 },
  "antigravity": { "defaultModel": "gemini-helium", "defaultThinking": "medium", "skipPermissions": true, "timeoutMinutes": 30 }
}
```

`antigravity.skipPermissions` (default `true`) adds `--dangerously-skip-permissions` to agy runs; set it to `false` to keep agy's own approval prompts. `cwd` is resolved against the session's working folder when relative.

## Not carried from the pi extensions

Background runs with wake messages and `/claude-stop`-style commands, `includeContext` conversation export, agy plan mode with its staged reviewer agent (only `accept-edits` runs), digest mode, TUI rendering and slash commands.

## Development

```sh
npm run check
npm test
```

## Permissions

The peers run with their own permissive defaults: `ask_claude` uses `mode: "full"` by default, `ask_codex` uses `sandbox: "danger-full-access"` by default, and `ask_antigravity` passes `--dangerously-skip-permissions` unless `antigravity.skipPermissions` is false. These runs do not pass through Pi Roam's approval gates (unlike `git-me`, Asana, Slack and Atlassian write tools): a delegated peer can edit files, commit or post as you. Pass a narrower `mode`/`sandbox` or set `skipPermissions: false` where you need a gate.

