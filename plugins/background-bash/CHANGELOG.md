# Changelog

## [0.1.3] - 2026-12-30

### Changed

- the session-folder lookup comes from the shared session core (`@estebanforge/pi-roam-session-core`); a remote session is refused with the same wording.

## [0.1.2] - 2026-12-27

### Changed

- `addJob` allocates the job id and derives its paths from it; the tool no longer repeats the id logic.
- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.


## [0.1.1] - 2026-12-27

### Changed

- the job document's transitions now live in `lib/jobs.ts` (`addJob`, `markStarted`, `markSpawnFailed`, `markMatched`, `markExitedBeforeMatch`, `markWaitStopped`, `recordExit`, `markKilled`, `markReported`, `wakeDue`, `listedJobs`, `ensureDir`); the tools and the watcher call named transitions instead of patching fields inline, so the wake rule and id counter have one owner and tests cover them.

## [0.1.0] - 2026-12-25

### Added

- Initial `estebanforge.backgroundbash` plugin, ported from `pi-bg-bash`: `bash_background` (detached run, optional `waitFor`), `bash_output`, `bash_wait`, `bash_kill`, `bash_tasks`, the per-conversation `BgDoc` job document and a watcher task that wakes the conversation with the exit state and output tail.
