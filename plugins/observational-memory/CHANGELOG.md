# Changelog

## [0.2.1] - 2026-12-31

### Fixed

- Observer chunks are sized to the model's declared flattened-prompt byte budget (`compat.promptBudgetBytes`), so an ACP provider no longer clips the middle of a large observer prompt silently. A single oversized entry (including non-ASCII text) is cut to the byte budget with a byte-safe prefix; the observer keeps at least half the budget for the chunk (trimming the oldest observations/reflections from the prompt, and sending nothing rather than marking entries observed unread when even that does not fit). Reflector prompts keep the most relevant observations when trimming, dropper prompts the oldest, and reflections are trimmed last.
- A catch-up timeout now records the observer failure against its coverage and halves the next observer chunk, like a `length` stop.

## [0.2.0] - 2026-12-31

### Added

- Session **Memory** status pane (`SessionParts`) showing live mode, model, coverage, pending observe/reflect token lag, pool usage, consolidation state, per-phase errors with timestamps, searchable reflections and observations (with Elanor checkbox dropped toggle), settled 600 ms task-graph refresh with live `settingsRevision` updates, and a manual **Run now** trigger that forces consolidation even below thresholds and reports the outcome.

### Fixed

- Consolidation now schedules a non-blocking single-flight `background: true` task from `onRunEnd` instead of blocking the conversation via `afterRun`, and skips task-owned subagent conversations.
- Handoff (`pi.reset`) entries are now observed and establish a new summary epoch so pre-handoff memories do not leak into post-handoff compaction summaries while remaining available via `recall_observations`.
- `beforeCompact` now honors `/compact <instructions>` by delegating to default compaction, skips subagents, ignores non-source and empty entries, and runs bounded catch-up observer chunks (with a 45 s deadline, transient retries, and concurrent-coverage re-check) before rendering the summary.
- `ConsolidateTask` now drains multi-chunk observer backlogs without stalling on small leading chunks or thresholds above 60k, normalizes integer source ids and rejects all-invalid observer/reflector replies without advancing coverage, gates the dropper on a winning reflection commit, backs off repeated observer failures (halving the chunk cap on `stopReason: "length"`), falls back to the session model when the configured model is missing, tracks per-phase errors with capped messages, caps tool results sent to the observer, ignores `recall_observations` tool output to prevent self-echo, and handles aborts without recording false errors.
- `renderSummary` now caps reflections and trims observations by ascending relevance tier (preserving `critical` entries over newer `low` ones).
- `recall_observations` now resolves 12-hex observation and reflection ids back to their original pre-compaction source transcript entries (capped per entry) and lists memories newest-first.
- `ObservationalMemory` worker remotes now wait for `open.ready()` and check `open.closing` before reading settings or starting tasks, and `ObservationalSettingsKind` enforces integer fields and `observationsPoolTargetTokens <= observationsPoolMaxTokens`.
- Switched the ledger to a rewindable `asOf`-forked document (`ledger-v2`) with seamless adoption of pre-v0.2 ledgers so forked conversations keep memory as of their fork entry.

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
