# ADR 0001: Shared ACP core as a published package

## Status

Accepted (2026-12-27)

## Context

`claude-provider` and `antigravity-provider` each carried their own copy of the ACP protocol code: six files were byte-identical (`jsonrpc.ts`, `events.ts`, `frame-guard.ts`, `redact.ts`, `usage-estimate.ts`, `prompt-text.ts`), three were renamed copies (`bridge.ts`, `client.ts`, `stream.ts`) and `bridged-stream.ts` had drifted 337 lines apart. Every protocol fix landed twice or not at all, and the Claude copy of the protocol was untested.

The plugins are published separately on npm and installed into Pi Roam individually. Pi Roam installs a plugin's runtime dependencies for npm/git sources, but its plugin build refuses a dependency resolved through a symlink and only admits files inside the plugin's own `node_modules` install top.

## Decision

Move the shared ACP code into `@estebanforge/pi-roam-acp-core` (`packages/acp-core`), a published npm package with one deep interface: `createAcpProvider(adapter)`. Each provider keeps only a small adapter (spawn spec, config option ids, permission policy, transient/empty-answer policy). Both plugins declare `@estebanforge/pi-roam-acp-core` as a runtime dependency.

The package ships built JavaScript (`dist/`, ESM with shared chunks) because Node's type stripping refuses `.ts` files under `node_modules` and the plugin build only resolves a real `node_modules` directory. Local development runs `npm run sync:packages`, which builds the package and copies it into the repo's and each consuming plugin's `node_modules`.

## Consequences

- One implementation, two providers; protocol fixes and tests live in one place.
- A new published package to version and release before the plugins that depend on it.
- Editing the core requires `npm run sync:packages` before a local plugin build sees the change.
- Discovery stays in each plugin because the two sources differ (Claude reads ACP `session/new` config options; agy parses its `models` command).
