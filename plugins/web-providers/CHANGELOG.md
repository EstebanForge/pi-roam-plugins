# Changelog

## [Unreleased]

### Fixed

- Brave research uses the research timeout and is not retried; Exa contents match results by URL; !command credentials time out and failures are not cached; research create is not retried; a single line over 50 KB is byte-sliced.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.webproviders` plugin, ported from `pi-web-providers`: `web_search`, `web_contents`, `web_answer` and `web_research` routed per tool through Exa and Brave, reading `~/.pi/agent/web-providers.json` with lazy credential resolution.
