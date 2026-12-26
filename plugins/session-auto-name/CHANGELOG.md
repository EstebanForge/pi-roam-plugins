# Changelog

## [0.1.0] - 2026-12-25

### Added

- `/name <text>` typed in chat renames the session through the Workspace rename tick; the message is replaced by a confirmation note for the model and kept out of the naming context.
- Initial `estebanforge.sessionautoname` plugin, ported from `@tangentyh/pi-auto-rename`: a small model call after the first answered run (or from the first user message alone) names the session and renames it while it still carries Pi Roam's mechanical first-message name; optional re-naming every N runs, only replacing a name the plugin set; the `Session auto name` settings thing.
