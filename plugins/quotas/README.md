# Quotas

Provider quota cards for Pi Roam: one page showing how much of each AI provider's limits is left, with server-saved settings to pick which providers show and in what order.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-quotas
```

## What it shows

- **A System card** at the top: CPU usage with a rolling 30-sample graph and a RAM meter (used / total), refreshed every 5 seconds while the page is open (Linux `/proc`, macOS `top`/`vm_stat`/`sysctl` on the Pi's machine).
- **A Quotas button in the coding rail** (below + New and Search, in the sidebar): opens the Quotas page at the place the rail is drawn from. It is a `CodingRailSections` header section, so the rail stays mounted and it follows the app's place.
- **A Quotas page** (the `Quotas` app, listed in Switch app and available as a Start app): one card per enabled provider with its plan and limit windows. Each window shows the percent left, a draining bar with an even-pace tick, a pace warning when the burn projects to run out, and the reset countdown.
- **Refresh** asks the server for a fresh check; the server caps provider contact at one round per 10 minutes and answers a stale snapshot at once while it revalidates in the background.
- **Settings**: the seeded `Quotas` thing (Settings → Things, or the page's settings button) lists every supported provider with a switch, drag handle and order arrows. All providers are off by default; the choice is saved on the server (in the thing), so every device sees the same page.

## Providers

| Provider | Source |
| --- | --- |
| Claude | `~/.claude/.credentials.json` OAuth token against the Anthropic usage endpoint (read-only: an expired token degrades the card, it never refreshes and logs Claude Code out) |
| Codex | `~/.codex/auth.json` against the ChatGPT usage endpoint |
| GitHub Copilot | `gh auth token`, else `~/.pi/agent/auth.json` (`github-copilot`) |
| Antigravity | `agy -p /quota --output-format json` (the CLI is the only source) |
| Zai GLM | `ZAI_API_KEY` (environment or `~/.config/pi-couch/keys.json`) |
| MiniMax | `MINIMAX_API_KEY` (environment or `~/.config/pi-couch/keys.json`) |
| Fireworks Nexus | the `nexus` CLI and `~/.nexus/minted-key.json` |

Quota data is fetched on the Pi's machine (the server), never from the browser, and credentials stay on that machine.
