# Changelog

## [0.1.0] - 2026-12-24

### Added

- Settings thing (`Observational memory`, seeded in Pi) with observe/reflect thresholds, pool cap and target, agent output budget, model and passive switch.
- Initial `estebanforge.observationalmemory` plugin, ported from `pi-observational-memory` (V3 memory model): observer, reflector and dropper stages run as a background Durable task after each answered run; compaction summarizes from the ledger (reflections, then active observations); `recall_observations` tool; config at `~/.config/pi/observational-memory.json`.
