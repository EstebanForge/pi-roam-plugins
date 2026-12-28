# Changelog

## [0.1.2] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.1] - 2026-12-25

### Fixed

- the Passive switch on the Settings page now carries its description (no background memory agents; compaction still summarizes from what is recorded).

## [0.1.0] - 2026-12-24

### Added

- Settings thing (`Observational memory`, seeded in Pi) with observe/reflect thresholds, pool cap and target, agent output budget, model and passive switch.
- Initial `estebanforge.observationalmemory` plugin, ported from `pi-observational-memory` (V3 memory model): observer, reflector and dropper stages run as a background Durable task after each answered run; compaction summarizes from the ledger (reflections, then active observations); `recall_observations` tool; config at `~/.config/pi/observational-memory.json`.
