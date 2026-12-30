# Changelog

## [0.1.2] - 2026-12-30

### Changed

- the session-folder lookup comes from the shared session core (`@estebanforge/pi-roam-session-core`) in both the tools and the startup hook; a remote session is refused with the same wording.

## [0.1.1] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.0] - 2026-12-25

### Added

- Initial `estebanforge.codegraph` plugin, ported from `@estebanforge/pi-codegraph-enhanced`: the eight `codegraph_*` tools proxying `codegraph serve --mcp` per call, `codegraph_reindex` for manual init/sync, the `CodeGraph settings` thing with `autoIndex`, and the first-request index gate (init when missing and enabled, sync on drift, rebuild on corruption, skip on lock or timeout).
