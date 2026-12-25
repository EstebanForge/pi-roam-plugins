# Changelog

## [Unreleased]

### Fixed

- the recall block is inserted before the user message, so ACP providers that send only the last user message still get the real prompt.

### Fixed

- search results honor the requested limit; the recall block stays for the whole run next to the user message; the HTTPS guard failure returns null instead of throwing in hooks; the delete card lists observation ids only for kind=observations.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.agentmemory` plugin, ported from `@estebanforge/pi-agentmemory`: `memory_health`, `memory_search`, `memory_save` and `memory_delete` (with a native approval request), automatic recall before requests, observe at run end with the outage queue, server auto-start for loopback addresses, the plaintext bearer guard and the `Agent memory` settings thing.
