# Changelog

## [0.1.2] - 2026-12-30

### Changed

- the server-machine check comes from the shared session core (`@estebanforge/pi-roam-session-core`).

## [0.1.1] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.0] - 2026-12-24

### Fixed

- bash rewrite only runs where the session runs on the server machine; nested code-mode results are not compacted; isError is passed to the compactor; partial configs keep the documented defaults.

### Added

- Initial `estebanforge.rtkoptimizer` plugin, ported from `@estebanforge/pi-rtk-optimizer`: `beforeTool` bash command rewriting through `rtk rewrite`, `afterTool` output compaction for `bash`, `read` and `grep`, and the upstream config file at `~/.config/pi/rtk-optimizer/config.json`.
