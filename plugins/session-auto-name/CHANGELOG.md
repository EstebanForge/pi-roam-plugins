# Changelog

## [0.1.0] - 2026-12-25

### Added

- `/name <text>` typed in chat renames the session through the Workspace rename tick; the turn's request carries only a one-line confirmation note (no system prompt, no history), and `/name` stays out of the naming context.
- Initial `estebanforge.sessionautoname` plugin, ported from `@tangentyh/pi-auto-rename`: a small model call after the first answered run (or from the first user message alone) names the session and renames it while it still carries Pi Roam's mechanical first-message name; optional re-naming every N runs, only replacing a name the plugin set; the `Session auto name` settings thing.
