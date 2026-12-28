# Changelog

## [0.1.1] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.0] - 2026-12-24

### Fixed

- read, apply and write happen in one commit so parallel calls do not lose updates or reuse ids.

### Added

- Initial `estebanforge.todos` plugin, ported from `@thoth-agents/pi-todo`: the `todo` tool (create, update, list, get, delete, clear, batch), the per-conversation `TodoDoc` document and the open-task prompt section.
