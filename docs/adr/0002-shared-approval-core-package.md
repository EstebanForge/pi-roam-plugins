# ADR 0002: Shared approval core as a published package

## Status

Accepted (2026-12-27)

## Context

`git-me`, `asana-me`, `slack-me` and `atlassian-me` each carried their own approval gate: the same loop (memo `Asked`, argument-change refusal, `RequestSettled` read, `raiseAsAgents`, park/resume, refusal wording) copied into four `gate.ts` files and already drifted (the summary-size check was missing in git-me, draft edits were applied only in three, only git-me fingerprinted external state). The approval request schemas and the approval card form were identical 67-line copies too. Three of the plugins also still carried a dead pre-approval `confirm.ts` dialog layer.

## Decision

Move the shared approval code into `@estebanforge/pi-roam-approval-core` (`packages/approval-core`), a published npm package with one deep module: `approvalGate(policy, harness?)` plus `decisionOf`/`approved`, the shared `ApprovalInput`/`ApprovalAnswer` schemas (`./schema`) and the shared `ApprovalForm` card (`./form`). Each plugin supplies only its policy (questions, edited-draft mapping, optional state fingerprint, request kind, wording). The dead `confirm.ts` layer and the `decision`/`postedContentExtras` plumbing were deleted.

Like the ACP core (ADR 0001), the package ships built `dist/` and local development copies it into each consuming plugin's `node_modules` with `npm run sync:packages`.

## Consequences

- One gate loop, four plugins; drift stops by construction.
- A second published package to version and release before its dependent plugins.
- Each plugin's `gate.ts` shrinks to its questions and its policy object.
