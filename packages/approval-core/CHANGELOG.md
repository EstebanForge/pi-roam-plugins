# Changelog

## [0.3.1] - 2026-12-31

### Fixed

- the draft header ("Commit message" / "Editable") is padded inline to line up with the text inside the text area below instead of sitting flush on its border.
- the result card's Open link is a borderless, row-height action: its own border no longer clashes with the file card's border or overflows the row's height.

## [0.3.0] - 2026-12-30

### Added

- the approval plugin kit: `./plugin` (`defineApprovalRequest`), `./plugin-server` (`defineApprovalServerFacet` / `serveApprovalRequests`), `./plugin-web` (`defineApprovalWebFacet` / `serveApprovalWeb`) and `./plugin-worker` (`defineApprovalWorkerFacet`). The git-me, Asana, Slack and Atlassian plugins now supply only their policy, tool definitions and wording; their duplicated request definitions, server facets and web facets are gone, and the git-me, Asana and Slack worker wiring is gone (Atlassian keeps its tools-switch worker).

## [0.2.0] - 2026-12-28

### Added

- the shared approval card is rebuilt for mobile and desktop: structured summary parsing (`parseApprovalSummary`), warning callouts, collapsible code and JSON blocks, destructive-tool styling (`isDestructiveTool`) and a responsive action bar (stacked labels and equal-width touch targets on narrow screens).
- `ApprovalResultCard` and `parseApprovalResult`: the transcript result card of an approved write, showing the success line and a clickable link to the created or updated resource (from the tool's `details` or its `url:` output line).

## [0.1.1] - 2026-12-27

### Fixed

- the summary size check runs after the state fingerprint suffix is added and also bounds the draft, refusing oversized cards with a clear block instead of a schema error.
- a policy with a state fingerprint refuses the write when the session folder cannot be resolved (never fingerprints the server's folder).

### Added

- Type declarations are emitted beside the built JS and `npm run typecheck` runs in `check`; tests drive `beforeTool` (changed arguments, changed state, refusals, edited draft, oversized card).

## [0.1.0] - 2026-12-27

### Added

- Initial `@estebanforge/pi-roam-approval-core` package: `approvalGate(policy, harness?)` over Pi Roam's native approval request (memoized request, argument-change and external-state-fingerprint refusal, edited-draft mapping, raise/park/resume, refusal wording), the shared `ApprovalInput`/`ApprovalAnswer` schemas and the shared `ApprovalForm` card.
