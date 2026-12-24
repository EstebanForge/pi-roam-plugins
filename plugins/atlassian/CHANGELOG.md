# Changelog

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.atlassian` plugin, ported from `@pi-stef/atlassian`: 54 Jira, Jira Software and Confluence tools.
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate.
- Basic auth from env only (`ATLASSIAN_BASE_URL` or `ATLASSIAN_DOMAIN`, `ATLASSIAN_EMAIL`, `ATLASSIAN_API_TOKEN`); the config-file fallback and Figma context are not carried.
