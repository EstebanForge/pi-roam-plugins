# Changelog

## [0.1.3] - 2026-12-28

### Fixed

- the observer and reflector now read `pi.harness.input` entries, so messages a person types reach the ledger (they were dropped: `pi.user` is only Durable's own continuation). A person's reply to an agent's question (`pi.things.reply`) and a drawn input a person sent (a widget's send) are read too; an agent, subagent or plugin input is labelled `[Input from <kind> <name> @ ...]` instead of `[User @ ...]`, since only a person's words are user assertions (issue #1, reported by @mharris717). Existing ledgers are not backfilled: coverage already advanced past the messages an older version skipped.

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
