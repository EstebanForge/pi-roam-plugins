# Changelog

## [0.1.1] - 2026-12-24

### Fixed

- approval cards show the Block Kit blocks and absolute image paths, and oversized calls are refused; relative image paths resolve against the session folder; downloaded filenames are sanitized.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.slack` plugin, ported from `@estebanforge/pi-slack-me`: `slack_list_channels`, `slack_read_messages`, `slack_read_thread`, `slack_search`, `slack_download_file`, `slack_post_message`, `slack_update_message`, `slack_delete_message`.
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate: the call parks until the person answers yes or no.
