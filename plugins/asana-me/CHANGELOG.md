# Changelog

## [0.1.1] - 2026-12-24

### Fixed

- approval cards list absolute image paths and oversized calls are refused; relative image paths resolve against the session folder; attachment downloads are confined to the session folder.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.asana` plugin, ported from `@estebanforge/pi-asana-me`: 20 Asana Work Graph tools (search, me, tasks, projects, status, custom fields, comments, attachments).
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate: the call parks until the person answers yes or no.
