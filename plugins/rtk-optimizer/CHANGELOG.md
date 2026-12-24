# Changelog

## [Unreleased]

### Fixed

- bash rewrite only runs where the session runs on the server machine; nested code-mode results are not compacted; isError is passed to the compactor; partial configs keep the documented defaults.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.rtkoptimizer` plugin, ported from `@estebanforge/pi-rtk-optimizer`: `beforeTool` bash command rewriting through `rtk rewrite`, `afterTool` output compaction for `bash`, `read` and `grep`, and the upstream config file at `~/.config/pi/rtk-optimizer/config.json`.
