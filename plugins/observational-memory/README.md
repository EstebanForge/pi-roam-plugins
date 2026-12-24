# Observational Memory

Keeps long sessions coherent across compactions, ported from `pi-observational-memory` to Pi Roam.

Instead of summarizing the raw history again at every compaction (a summary of a summary of a summary), memory is built while you work:

- **Observations**: an observer reads the conversation since its last coverage (after each answered run, once enough source tokens gathered) and records timestamped, rated single-line facts with the source entry ids that support them.
- **Reflections**: a reflector distills durable facts (user preferences, decisions, constraints, completed outcomes) from the active observations when enough new tokens gathered.
- **Compaction**: the compaction summary is rendered from the ledger (reflections, then the active observations that fit the pool cap) instead of re-summarizing the history, so compaction is fast and keeps the decisions. An empty ledger declines and the default summarizer runs.
- **Dropper**: when the active observation pool exceeds its cap, the dropper marks the safest observations dropped (preferring ones already covered by reflections and older ones).
- **Recall**: the `recall_observations` tool returns stored observations and reflections by id or words, so the agent can pull the exact record a summary mentions.

The ledger is a Durable conversation document (`estebanforge.observationalmemory.ledger`), so it survives restarts and forks start clean.

## Settings

An **Observational memory** thing in Settings (seeded in Pi with the defaults; a nearer one overrides it for its subtree) holds every knob:

| Setting | Default | Meaning |
| --- | --- | --- |
| Observe after tokens | 10000 | Source tokens since the last observation before the observer reads the conversation |
| Reflect after tokens | 20000 | Source tokens since the last reflection before the reflector distills durable facts |
| Observation pool cap (tokens) | 20000 | When active observations exceed this the dropper runs; compaction keeps this much |
| Observation pool target (tokens) | 10000 | What the dropper aims for |
| Memory agent output tokens | 32000 | Output budget of each observer, reflector and dropper call |
| Memory model (provider/id) | empty | Model the memory agents use; empty uses the session's model |
| Passive | off | No background memory agents; compaction still summarizes from what is already recorded |

## Differences from the pi extension

- The memory agents reply with one JSON object instead of calling tools (`record_observations`, `record_reflections`, `drop_observations`); the observer and reflector run one call each per consolidation.
- Compaction is triggered by Pi Roam's own compaction policy (automatic thresholds or manual compaction); the plugin does not force it at `compactAfterTokens`. The summary it supplies comes from the ledger.
- When the observer reviews a chunk and records nothing, coverage still advances (the pi extension leaves it and backs off), so the same chunk is not re-read every run.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-observational-memory
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/observational-memory
```

## Development

```sh
npm run check
npm test
```
