# Changelog

## [0.1.2] - 2026-12-26

### Removed

- The `agents_home` prompt section that read `~/.agents/AGENTS.md` into the agents' prompt. The plugin now only injects nested `AGENTS.md` files on `read`.

## [0.1.1] - 2026-12-24

### Fixed

- nested AGENTS.md text is injected only while it fits the read result cap, so a directory is never marked injected after truncation.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.agentsmd` plugin: reads `~/.agents/AGENTS.md` (and the other AGENTS.md names, in Pi's order) on the server's machine and on the session's machine into the agents' prompt, tagged as `project_instructions`.
- Nested AGENTS.md injection on `read`, ported from `pi-nested-agents-md`: walk-up discovery below the working folder, outermost first, once per conversation, cache cleared on compaction, containment under the working folder, 32 KiB per file and 128 KiB per read, code-point-safe truncation.
