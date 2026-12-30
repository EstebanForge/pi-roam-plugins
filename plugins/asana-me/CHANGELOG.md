# Changelog

## [0.2.1] - 2026-12-30

### Changed

- the approval request definition, server facet, web facet and worker extension now come from the shared approval plugin kit (`@estebanforge/pi-roam-approval-core/plugin`, `/plugin-server`, `/plugin-web`, `/plugin-worker`); the plugin keeps its policy, tool definitions and wording. Requires `@estebanforge/pi-roam-approval-core` ^0.3.0.
- the tools go through the shared session core tool bridge (`@estebanforge/pi-roam-session-core`): the duplicated `ToolDefinition` types and tool adapter are gone.

### Fixed

- tools that read or write local files (asana_add_comment with images and asana_attachment_download) now refuse a session working on another machine instead of resolving paths against the server's folder; API-only tools still work there.

## [0.2.0] - 2026-12-28

### Added

- approved comment writes show their success line and the task URL as a clickable result card in the transcript.
- task create/update and set-custom-fields results include the task permalink; create/update and set-custom-fields also get the result card.

## [0.1.3] - 2026-12-27

### Fixed

- custom field values are typed for `resolveField`, and the tool result import path is corrected.

## [0.1.2] - 2026-12-27

### Changed

- the approval gate now comes from the shared `@estebanforge/pi-roam-approval-core` package (gate loop, request schemas, approval card form); this plugin keeps only its questions, its policy and, where it applies, its edited-draft mapping and state fingerprint. The gate now also refuses a summary over the approval card limit for every plugin.

### Removed

- the dead pre-approval `confirm.ts` dialog layer, the `decision`/`postedContentExtras` plumbing, and the local copies of the approval form and request schemas.

## [0.1.1] - 2026-12-24

### Fixed

- approval cards list absolute image paths and oversized calls are refused; relative image paths resolve against the session folder; attachment downloads are confined to the session folder.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.asana` plugin, ported from `@estebanforge/pi-asana-me`: 20 Asana Work Graph tools (search, me, tasks, projects, status, custom fields, comments, attachments).
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate: the call parks until the person answers yes or no.
