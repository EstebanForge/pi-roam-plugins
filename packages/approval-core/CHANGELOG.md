# Changelog

## [0.1.1] - 2026-12-27

### Fixed

- the summary size check runs after the state fingerprint suffix is added and also bounds the draft, refusing oversized cards with a clear block instead of a schema error.
- a policy with a state fingerprint refuses the write when the session folder cannot be resolved (never fingerprints the server's folder).

### Added

- Type declarations are emitted beside the built JS and `npm run typecheck` runs in `check`; tests drive `beforeTool` (changed arguments, changed state, refusals, edited draft, oversized card).

## [0.1.0] - 2026-12-27

### Added

- Initial `@estebanforge/pi-roam-approval-core` package: `approvalGate(policy, harness?)` over Pi Roam's native approval request (memoized request, argument-change and external-state-fingerprint refusal, edited-draft mapping, raise/park/resume, refusal wording), the shared `ApprovalInput`/`ApprovalAnswer` schemas and the shared `ApprovalForm` card.
