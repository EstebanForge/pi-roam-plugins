# Observational Memory

Keeps long sessions coherent across compactions, ported from `pi-observational-memory` to Pi Roam.

Instead of summarizing the raw history again at every compaction (a summary of a summary of a summary), memory is built while you work:

- **Observations**: a non-blocking background observer drains unobserved source chunks after answered runs (up to 6 chunks per run once enough source tokens gather, with exponential backoff and chunk-budget halving on repeated failures) and records timestamped, rated single-line facts with the source entry ids that support them.
- **Reflections**: a reflector distills durable facts (user preferences, decisions, constraints, completed outcomes) from active observations once enough observed tokens gather, never advancing past observed coverage.
- **Compaction**: `beforeCompact` skips subagent conversations and custom `/compact <instructions>` requests (letting the default summarizer handle them), ignores non-source and empty entries, runs bounded catch-up observer chunks (up to 4 chunks with a 45 s deadline) for any unobserved source entries before the cut (unless passive), and renders the current-epoch compaction summary from the ledger (preserving critical observations over low-relevance ones when trimming and capping reflections).
- **Handoff isolation**: `pi.reset` handoff entries are observed and start a fresh summary epoch so pre-handoff memories never leak into post-handoff compactions while remaining accessible via `recall_observations`.
- **Dropper**: after a fresh reflection succeeds in the same cycle and the active observation pool exceeds its cap, the dropper marks the safest observations dropped.
- **Recall**: `recall_observations` recovers the original pre-compaction source transcript entries when given a 12-hex observation or reflection id (capped per entry), or searches/lists stored memories newest-first by keyword.
- **Status pane**: a **Memory** side pane in every session shows live coverage, pending token lag, consolidation status, per-phase errors, reflections, and observations, with a **Run now** trigger that forces consolidation immediately even below thresholds and reports the result.
- **Subagents skipped**: task-owned subagent conversations do not run background memory agents or ledger compaction.

The ledger is a rewindable Durable conversation document (`estebanforge.observationalmemory.ledger-v2`, `fork: "asOf"`), so it survives restarts and forked conversations inherit memory as of their fork point. Existing pre-v0.2 ledgers (`estebanforge.observationalmemory.ledger`, `fork: "initial"`) are read and adopted automatically on the next write; forks created from before adoption start empty and re-observe their inherited history.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-observational-memory
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/observational-memory
```

## Settings

An **Observational memory** thing in Settings (seeded in Pi with the defaults; a nearer one overrides it for its subtree) holds every knob:

| Setting                          | Default | Meaning                                                                                |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------- |
| Observe after tokens             | 10000   | Source tokens since the last observation before the observer reads the conversation    |
| Reflect after tokens             | 20000   | Source tokens since the last reflection before the reflector distills durable facts    |
| Observation pool cap (tokens)    | 20000   | When active observations exceed this the dropper runs; compaction keeps this much      |
| Observation pool target (tokens) | 10000   | What the dropper aims for                                                              |
| Memory agent output tokens       | 32000   | Output budget of each observer, reflector and dropper call                             |
| Memory model (provider/id)       | empty   | Model the memory agents use; empty uses the session's model                            |
| Passive                          | off     | No background memory agents; compaction summarizes from recorded memory only when fully covered, otherwise uses default compaction |

## Differences from the pi extension

- The memory agents reply with one JSON object instead of calling tools (`record_observations`, `record_reflections`, `drop_observations`); the observer drains up to 6 chunks per background consolidation run (and up to 4 catch-up chunks before compaction), followed by one reflector and optional dropper call.
- Compaction is triggered by Pi Roam's own compaction policy (automatic thresholds or manual compaction); the plugin does not force it at `compactAfterTokens`. Custom `/compact <instructions>` requests delegate to Pi Roam's default summarizer.
- When the observer reviews a chunk and returns an explicit empty list, coverage advances so the same chunk is not re-read every run; if all returned items fail validation, coverage stays put and the observer backs off.
- If a configured memory model is missing, the plugin falls back to the conversation's session model with a reported warning.

## Development

```sh
npm run check
npm test
```
