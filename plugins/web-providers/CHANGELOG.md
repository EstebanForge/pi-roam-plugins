# Changelog

## [0.1.1] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.0] - 2026-12-24

### Fixed

- Brave research uses the research timeout and is not retried; Exa contents match results by URL; !command credentials time out and failures are not cached; research create is not retried; a single line over 50 KB is byte-sliced.

### Added

- Initial `estebanforge.webproviders` plugin, ported from `pi-web-providers`: `web_search`, `web_contents`, `web_answer` and `web_research` routed per tool through Exa and Brave, reading `~/.pi/agent/web-providers.json` with lazy credential resolution.
