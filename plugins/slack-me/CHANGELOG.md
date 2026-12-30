# Changelog

## [0.2.1] - 2026-12-30

### Changed

- the approval request definition, server facet, web facet and worker extension now come from the shared approval plugin kit (`@estebanforge/pi-roam-approval-core/plugin`, `/plugin-server`, `/plugin-web`, `/plugin-worker`); the plugin keeps its policy, tool definitions and wording. Requires `@estebanforge/pi-roam-approval-core` ^0.3.0.
- the tools go through the shared session core tool bridge (`@estebanforge/pi-roam-session-core`): the duplicated `ToolDefinition` types and tool adapter are gone.

### Fixed

- tools that read or write local files (slack_post_message with images) now refuse a session working on another machine instead of resolving paths against the server's folder; API-only tools still work there.

## [0.2.0] - 2026-12-28

### Added

- posted and edited messages now include their permalink (from `chat.getPermalink`, else the workspace URL) in the tool output, and show a clickable result card in the transcript.

## [0.1.3] - 2026-12-27

### Fixed

- the approval draft is read-only when `blocks` carry the visible message (editing the fallback text no longer misleads).

## [0.1.2] - 2026-12-27

### Changed

- the approval gate now comes from the shared `@estebanforge/pi-roam-approval-core` package (gate loop, request schemas, approval card form); this plugin keeps only its questions, its policy and, where it applies, its edited-draft mapping and state fingerprint. The gate now also refuses a summary over the approval card limit for every plugin.

### Removed

- the dead pre-approval `confirm.ts` dialog layer, the `decision`/`postedContentExtras` plumbing, and the local copies of the approval form and request schemas.

## [0.1.1] - 2026-12-24

### Fixed

- approval cards show the Block Kit blocks and absolute image paths, and oversized calls are refused; relative image paths resolve against the session folder; downloaded filenames are sanitized.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.slack` plugin, ported from `@estebanforge/pi-slack-me`: `slack_list_channels`, `slack_read_messages`, `slack_read_thread`, `slack_search`, `slack_download_file`, `slack_post_message`, `slack_update_message`, `slack_delete_message`.
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate: the call parks until the person answers yes or no.
