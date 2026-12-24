# Todos

Session-owned task lists with `blockedBy` links, open-task reinjection into the prompt and a `todo` tool, ported from `@thoth-agents/pi-todo` (a fork of `@juicesharp/rpiv-todo`).

## Tool

`todo` with `action` one of `create`, `update`, `list`, `get`, `delete`, `clear`, `batch`:

- `create`: `subject` (required), optional `group`, `description`, `activeForm`, `status` (`pending` default, `in_progress`, `completed`), `blockedBy` ids, `owner`, `metadata`.
- `update`: `id` plus at least one of `subject`, `group`, `description`, `activeForm`, `status`, `owner`, `metadata`, `addBlockedBy`, `removeBlockedBy`. Status follows `pending → in_progress → completed` (parallel `in_progress` allowed); `deleted` is a tombstone reachable from any state. `blockedBy` cycles are rejected. `metadata` values of `null` delete a key.
- `list`: `status` filter, `includeDeleted`.
- `get`: `id`, with the `blocks` derived from other tasks' `blockedBy`.
- `delete`: tombstone `id`.
- `clear`: reset the list (ids start at 1 again).
- `batch`: 1-50 atomic `create`/`update`/`delete` ops with call-scoped `ref` names; `id` and dependency fields take task ids or refs of earlier creates in the same call.

The list is stored per conversation in the `TodoDoc` Durable document, so it survives restarts and replays with the conversation. Error results follow upstream (`Error: ...`).

## Prompt section

Before each request the `todos` section lists the conversation's open tasks (`pending` and `in_progress`), their `activeForm` while in progress and their `blockedBy` links, marked as task data, not instructions. A fully completed list shows nothing.

## Not carried from the pi extension

The `/todos` TUI command and panel, the shared Work panel provider, pi-core `thoth:todo:state` events, theme rendering, and the `archive` action.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-todos
```

## Development

```sh
npm run check
npm test
```
