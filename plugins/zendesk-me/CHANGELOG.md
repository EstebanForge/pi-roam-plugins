# Changelog

## [0.1.4] - 2026-12-30

### Changed

- the tools go through the shared session core tool bridge (`@estebanforge/pi-roam-session-core`): the duplicated `ToolDefinition` types and tool adapter are gone.

## [0.1.3] - 2026-12-27

### Fixed

- attachment downloads write into a fresh `mkdtemp` directory instead of a predictable shared temp path; the tool result import path is corrected.

## [0.1.2] - 2026-12-27

### Fixed

- the token cache now uses the token response's `expires_in` (1800 s when absent) instead of a hardcoded 1800 s.
- the auth module owns the token lifecycle: `withZendeskAuth` acquires the token, honours its expiry and performs the single 401 `invalid_token` re-mint retry; `api.ts` only sends and classifies responses.

## [0.1.1] - 2026-12-24

### Fixed

- the OAuth token request has a 30 s timeout.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.zendesk` plugin, ported from `@estebanforge/pi-zendesk-me`: `zendesk_get_ticket`, `zendesk_get_comments`, `zendesk_search`, `zendesk_get_user`, `zendesk_get_organization`, `zendesk_download_attachment`, `zendesk_get_view`.
