# Changelog

## [0.2.1] - 2026-12-30

### Changed

- the approval request definition, server facet, web facet and worker extension now come from the shared approval plugin kit (`@estebanforge/pi-roam-approval-core/plugin`, `/plugin-server`, `/plugin-web`, `/plugin-worker`); the plugin keeps its policy, tool definitions and wording. Requires `@estebanforge/pi-roam-approval-core` ^0.3.0.
- the tools go through the shared session core tool bridge (`@estebanforge/pi-roam-session-core`): the duplicated `ToolDefinition` types and tool adapter are gone, and the session-folder lookup comes from `sessionFolder`.

## [0.2.0] - 2026-12-28

### Added

- approved writes (commit, pull request, comments, reviews, issues, discussions) show their success line and a clickable URL as a result card in the transcript.

## [0.1.3] - 2026-12-27

### Fixed

- a relative `cwd` argument is resolved against the session folder in the tools as in the gate fingerprint (approving one repo no longer writes to another).
- the shell-commit block also covers `bash_background` and `rtk git commit`, and its message no longer mentions a removed toggle or dialog.
- the approval card names the repository (and the branch and base for a pull request); dead dialog-era summary code is gone.
- `fromTitleBodyPrefill` gets its fallback title again, so deleting the separator no longer throws.
- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.


## [0.1.2] - 2026-12-27

### Changed

- the approval gate now comes from the shared `@estebanforge/pi-roam-approval-core` package (gate loop, request schemas, approval card form); this plugin keeps only its questions, its policy and, where it applies, its edited-draft mapping and state fingerprint. The gate now also refuses a summary over the approval card limit for every plugin.

### Removed

- the dead pre-approval `confirm.ts` dialog layer, the `decision`/`postedContentExtras` plumbing, and the local copies of the approval form and request schemas.

## [0.1.1] - 2026-12-24

### Fixed

- approval captures a repository state fingerprint (staged digest, branch, repo) shown on the card and verified on wake; the shell git commit block is wired to the bash boundary; relative image paths resolve against the session folder.

## [0.1.0] - 2026-12-23

### Added

- Initial `estebanforge.gitme` plugin, ported from `@estebanforge/pi-git-me`: 15 tools (status, diff, log, current branch, PR info, commit, PR upsert, PR comment, PR review, issue comment, issue comment edit, PR comment edit, issue create, discussion create, discussion comment).
- Write tools ask a person for approval on a card under the call (or in the Inbox) before they run, on Pi Roam's native request type and `beforeTool` gate.
- Runs git and gh in the session's working folder on the machine Pi Roam's server runs on; refuses sessions working on another machine.
