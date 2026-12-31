# Plugins for Pi Roam

Plugins for [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam). Each folder in `plugins/` is a standalone npm package and Pi Roam plugin.

> **Want to connect to your Pi Roam safely and privately?** The official Pi Roam apps reach your server through Radius, which terminates TLS at its servers and relays your pages and prompts in plaintext inside them. These shells embed a Tailscale node instead, so traffic stays end to end between you and your Pi:
>
> - [Pi Roam Clients](https://github.com/EstebanForge/pi-roam-clients): desktop shell (Tauri) and mobile shells with an embedded Tailscale node, no VPN app needed.

| Plugin | What it does |
| --- | --- |
| [Agent Memory](plugins/agentmemory/README.md) | Cross-session memory through the agentmemory REST API: recall before requests, observe at run end, save and search tools |
| [Agents MD](plugins/agents-md/README.md) | Injects nested `AGENTS.md` files on `read` |
| [Antigravity Provider](plugins/antigravity-provider/README.md) | Gemini and Claude models in Pi Roam through the `agy` CLI (`agy acp`), with that command's own Google login |
| [Artifacts](plugins/artifacts/README.md) | Agent-declared visual deliverables (markdown, HTML, image slideshows, links) in a session's right-panel Artifacts tab |
| [Asana](plugins/asana-me/README.md) | Asana Work Graph tools that act as you |
| [Ask Peer](plugins/ask-peer/README.md) | Delegates a task to the Claude Code, Codex or Antigravity CLI |
| [Ask User Question](plugins/ask-user-question/README.md) | A structured questionnaire the model puts to a person instead of guessing |
| [Atlassian](plugins/atlassian-me/README.md) | Jira and Confluence tools that act as you |
| [At a Glance](plugins/at-a-glance/README.md) | At-a-glance app with pending Inbox requests, active, unread and recent sessions across projects, plus the quick-chat composer |
| [Background Bash](plugins/background-bash/README.md) | Runs shell commands detached in the background, reads output, waits, kills, and wakes the agent on exit |
| [Claude Provider](plugins/claude-provider/README.md) | Claude models through Claude Code's ACP adapter and your Claude Code login |
| [Codex](plugins/codex-provider/README.md) | Codex models through the Codex ACP adapter (`codex-acp`) and your Codex login |
| [CodeGraph](plugins/codegraph/README.md) | Structural code tools over the local CodeGraph index, with automatic index maintenance |
| [Git Me](plugins/git-me/README.md) | Git and GitHub tools that act as you |
| [Observational Memory](plugins/observational-memory/README.md) | Background observations and reflections; compaction summarizes from them |
| [Quotas](plugins/quotas/README.md) | Provider quota cards (Claude, Codex, GitHub Copilot, Antigravity, Zai GLM, MiniMax, Fireworks Nexus) with a CPU/RAM System card, plus server-saved provider toggles and ordering |
| [Redact Secrets](plugins/redact-secrets/README.md) | Redacts secrets, certificates, PII and connection strings from tool output before the model sees them |
| [Replies](plugins/replies/README.md) | Suggests replies and actions above the message box, and marks the words that matter most in an answer |
| [RTK Optimizer](plugins/rtk-optimizer/README.md) | Rewrites bash commands to their rtk equivalents and compacts noisy tool output |
| [Session Auto Name](plugins/session-auto-name/README.md) | Names a session from its first message with a small model call |
| [Slack](plugins/slack-me/README.md) | Slack tools that act as you |
| [Theme: Catppuccin Mocha](plugins/theme-catppuccin-mocha/README.md) | Applies the Catppuccin Mocha palette to Pi Roam dark mode |
| [Todos](plugins/todos/README.md) | Session-owned task lists with open-task reinjection |
| [Visual Answers](plugins/visuals/README.md) | Tables, charts, drawings, forms and small tools in agent answers, plus pictures and short films |
| [Voice Input](plugins/voice-input/README.md) | Dictate into the composer with the plugin's own Parakeet speech server on this machine, a given address, or the browser's recognizer |
| [Web Providers](plugins/web-providers/README.md) | Web search, contents, grounded answers and research routed per tool through Exa and Brave |
| [Zendesk](plugins/zendesk-me/README.md) | Zendesk Support read tools |

## Development

```sh
npm run verify
```

`packages/` holds the shared published packages: `@estebanforge/pi-roam-acp-core` (used by the Claude, Antigravity and Codex providers), `@estebanforge/pi-roam-approval-core` (used by the git-me, Asana, Slack and Atlassian write gates), `@estebanforge/pi-roam-session-core` (the session folder and extension-tool bridge used by the tool plugins) and `@estebanforge/pi-roam-agy-models` (the agy model grammar shared by the Antigravity provider and ask-peer). After editing any of them, run `npm run sync:packages` so the plugins' local builds see the new build; their tests run with `npm run test:packages`.

Each plugin tests against a fake CLI binary and needs no login or network. See [AGENTS.md](AGENTS.md) for conventions.

## License

MIT (`LICENSE`).
