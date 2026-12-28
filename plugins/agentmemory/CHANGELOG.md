# Changelog

## [0.2.0] - 2026-12-28

### Added

- the delete approval card shares the redesigned approval components (warning callout, metadata grid, responsive destructive action bar).
- an approved delete shows its success line as a result card in the transcript (nothing when the engine removed no records).

## [0.1.2] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.1] - 2026-12-25

### Fixed

- the recall block is inserted before the user message, so ACP providers that send only the last user message still get the real prompt.
- search results honor the requested limit; the recall block stays for the whole run next to the user message; the HTTPS guard failure returns null instead of throwing in hooks; the delete card lists observation ids only for kind=observations.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.agentmemory` plugin, ported from `@estebanforge/pi-agentmemory`: `memory_health`, `memory_search`, `memory_save` and `memory_delete` (with a native approval request), automatic recall before requests, observe at run end with the outage queue, server auto-start for loopback addresses, the plaintext bearer guard and the `Agent memory` settings thing.
