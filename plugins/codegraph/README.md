# CodeGraph

Structural code tools over the local CodeGraph index (the `codegraph` CLI), ported from `@estebanforge/pi-codegraph-enhanced` (a fork of `@vndv/pi-codegraph`).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-codegraph
```

## Tools

Each tool proxies one request to `codegraph serve --mcp --path <project>` over stdio JSON-RPC (one session per call, 20 s timeout, killed on abort or timeout, stderr sanitized; a failed call is marked as an error). `projectPath` is optional and defaults to the session's working folder; a relative path resolves against it. A project outside the session's working folder is only touched when it already has a `.codegraph` index. Runs on the machine Pi Roam's server runs on; a session working on another machine is refused.

- `codegraph_search(query, kind?, limit?)`: symbol search by name, locations only.
- `codegraph_node(symbol, includeCode?)`: one symbol's details with callers and callees trail.
- `codegraph_files(path?, pattern?, format?, includeMetadata?, maxDepth?)`: indexed file tree (tree/flat/grouped).
- `codegraph_callers(symbol, limit?)` and `codegraph_callees(symbol, limit?)`: callers or callees of a symbol.
- `codegraph_impact(symbol, depth?)`: impact radius of changing a symbol.
- `codegraph_explore(query, maxFiles?)`: source for several related symbols grouped by file.
- `codegraph_status()`: index status, plus the last auto-index action.
- `codegraph_reindex(action, projectPath?)`: manual index work, what `/codegraph init` and `/codegraph sync` did in the pi extension. `init` runs the gate (create when missing, sync drift, rebuild on corruption); `sync` checks the index first, refuses a missing or unreadable one (pointing at `init`), and refreshes an existing one. Index work (gate and manual) is serialized per project.

## Auto-index

The settings thing `CodeGraph settings` (`estebanforge.codegraph.settings`, seeded, override) has one switch: `autoIndex` (default off).

- On the first request of a conversation for its working folder, the gate runs fire-and-forget (never awaited, never blocks the answer).
- `codegraph` missing: `unavailable`.
- `.codegraph/` missing: `codegraph init -i` only when `autoIndex` is on; otherwise skipped.
- `.codegraph/` present: `status --json`; corrupt or unreadable → `index -f -q` (rebuilt); drift → `sync -q` (synced); clean → skipped; lock failure or timeout → busy (another process owns the index; skip rather than fight it).
- The last action is kept in memory per project and shown by `codegraph_status`; `busy` and `unavailable` are retried on a later request of the conversation.

## Not carried from the pi extension

The footer status chip, the `/codegraph` command and its TUI settings modal, the flags file (`pi-codegraph-enhanced.json`), the Windows PowerShell shim (Pi Roam's server runs on Linux or macOS), the `resources_discover` hook (replaced by the first-request gate), and the pi-specific guidance wording about the status chip.

## Development

```sh
npm run check
npm test
```
