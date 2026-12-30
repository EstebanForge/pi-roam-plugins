# Changelog

## [0.2.1] - 2026-12-30

### Changed

- the approval request definition, server facet and web facet now come from the shared approval plugin kit (`@estebanforge/pi-roam-approval-core/plugin`, `/plugin-server`, `/plugin-web`); the worker keeps its tools-switch `thingHarness`, and the plugin keeps its policy, tool definitions and wording. Requires `@estebanforge/pi-roam-approval-core` ^0.3.0.
- the tools go through the shared session core tool bridge (`@estebanforge/pi-roam-session-core`): the duplicated `ToolDefinition` types and tool adapter are gone; the download path check and write result mapping stay as the bridge's policy.

## [0.2.0] - 2026-12-28

### Added

- approved Jira and Confluence writes now carry their success line and, where the result has a page (Jira issues, comments, boards, Confluence pages), its browser URL, shown as a clickable result card in the transcript.

## [0.1.3] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.2] - 2026-12-27

### Changed

- the approval gate now comes from the shared `@estebanforge/pi-roam-approval-core` package (gate loop, request schemas, approval card form); this plugin keeps only its questions, its policy and, where it applies, its edited-draft mapping and state fingerprint. The gate now also refuses a summary over the approval card limit for every plugin.

### Removed

- the dead pre-approval `confirm.ts` dialog layer, the `decision`/`postedContentExtras` plumbing, and the local copies of the approval form and request schemas.

## [0.1.1] - 2026-12-24

### Fixed

- oversized approval calls are refused instead of cut; jira_download_attachments outputDir is confined to the session folder.

## [0.1.0] - 2026-12-23

### Added

- Tool group switches (`Atlassian tools` thing, seeded in Pi): Jira, Jira Software and Confluence can each be turned off to keep its tools out of the agents' context.
- Initial `estebanforge.atlassian` plugin, ported from `@pi-stef/atlassian`: 54 Jira, Jira Software and Confluence tools.
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate.
- Basic auth from env only (`ATLASSIAN_BASE_URL` or `ATLASSIAN_DOMAIN`, `ATLASSIAN_EMAIL`, `ATLASSIAN_API_TOKEN`); the config-file fallback and Figma context are not carried.
