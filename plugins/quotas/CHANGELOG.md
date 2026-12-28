# Changelog

## [0.1.0] - 2026-12-27

### Added

- Initial `estebanforge.quotas` plugin: a System card (CPU graph and RAM meter, sampled every 5 s from the Pi's machine) above the provider cards, a Quotas page with provider cards (Claude, Codex, GitHub Copilot, Antigravity, Zai GLM, MiniMax, Fireworks Nexus), a server-side cached snapshot (10-minute TTL with stale-while-revalidate), and a Quotas button in the coding rail header, a server-saved settings thing to pick which providers show and their order.
