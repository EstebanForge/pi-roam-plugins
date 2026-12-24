# RTK Optimizer

Rewrites `bash` commands to their `rtk` equivalents and compacts noisy tool output, ported from `@estebanforge/pi-rtk-optimizer` (itself a fork of MasuRii's `pi-rtk-optimizer`, MIT).

## Hooks

- `beforeTool` on `bash`: asks `rtk rewrite <command>` for the equivalent and replaces the command when `rtk` changes it (exit 0 or 3). Commands that already call `rtk`, empty commands and commands `rtk` does not know stay as they are. When the `rtk` binary is missing, commands run unchanged (guarded, re-probed every 30s). `mode: "suggest"` does nothing here because Pi Roam has no terminal notice to show the suggestion.
- `afterTool` on `bash`, `read` and `grep`: compacts the text output through the upstream pipeline (ANSI strip, test aggregation, build filtering, git compaction, linter aggregation, search grouping, source-code filtering, smart truncation, anchor-safe read compaction, hard truncation). `write` and `edit` results are left alone.

## Configuration

Optional `~/.config/pi/rtk-optimizer/config.json` (`$XDG_CONFIG_HOME/pi/rtk-optimizer/config.json`); defaults match the upstream extension:

```json
{
  "enabled": true,
  "mode": "rewrite",
  "guardWhenRtkMissing": true,
  "showRewriteNotifications": true,
  "outputCompaction": {
    "enabled": true,
    "stripAnsi": true,
    "readCompaction": { "enabled": false },
    "truncate": { "enabled": true, "maxChars": 12000 },
    "sourceCodeFilteringEnabled": false,
    "preserveExactSkillReads": false,
    "sourceCodeFiltering": "none",
    "smartTruncate": { "enabled": false, "maxLines": 220 },
    "aggregateTestOutput": true,
    "filterBuildOutput": true,
    "compactGitOutput": true,
    "aggregateLinterOutput": true,
    "groupSearchOutput": true,
    "trackSavings": true
  }
}
```

`rtk` must be on PATH (the extension resolves it with `which rtk`). Skill reads are recognized under `~/.agents/skills`.

## Not carried from the pi extension

The `/rtk` settings modal and subcommands, command completions, terminal rewrite notifications, session metrics display, streaming bash partial-result sanitization and the Windows command fixups (Pi Roam's server runs on Linux or macOS).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-rtk-optimizer
```

## Development

```sh
npm run check
npm test
```
