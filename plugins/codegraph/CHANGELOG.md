# Changelog

## [0.1.0] - 2026-12-25

### Added

- Initial `estebanforge.codegraph` plugin, ported from `@estebanforge/pi-codegraph-enhanced`: the eight `codegraph_*` tools proxying `codegraph serve --mcp` per call, `codegraph_reindex` for manual init/sync, the `CodeGraph settings` thing with `autoIndex`, and the first-request index gate (init when missing and enabled, sync on drift, rebuild on corruption, skip on lock or timeout).
