# Changelog

## [Unreleased]

### Fixed

- read, apply and write happen in one commit so parallel calls do not lose updates or reuse ids.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.todos` plugin, ported from `@thoth-agents/pi-todo`: the `todo` tool (create, update, list, get, delete, clear, batch), the per-conversation `TodoDoc` document and the open-task prompt section.
