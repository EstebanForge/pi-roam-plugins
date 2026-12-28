# Changelog

## [0.1.2] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.1] - 2026-12-27

### Changed

- the settings shape is declared once in `contract.ts` (schema, derived type and `SETTINGS_KEYS`): the worker passes the settings whole to the task, the server derives its fields from the key list, and the settings page drives both its make form and its Settings part from one field descriptor table.

## [0.1.0] - 2026-12-25

### Added

- `/name <text>` typed in chat renames the session through the Workspace rename tick; the turn's request carries only a one-line confirmation note (no system prompt, no history), and `/name` stays out of the naming context.
- Initial `estebanforge.sessionautoname` plugin, ported from `@tangentyh/pi-auto-rename`: a small model call after the first answered run (or from the first user message alone) names the session and renames it while it still carries Pi Roam's mechanical first-message name; optional re-naming every N runs, only replacing a name the plugin set; the `Session auto name` settings thing.
