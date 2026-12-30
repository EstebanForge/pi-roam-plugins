# @estebanforge/pi-roam-session-core

Shared session plumbing for Pi Roam plugins.

- `sessionFolder(harness, conversationId, context)`: the session's working folder on the machine Pi Roam's server runs on, with a typed refusal when it is unavailable or remote.
- `roamTools(defs, options)`: adapts ported extension tool definitions into Pi Roam direct tools, with optional preparation (session folder, path confinement) and result mapping.

Both are published as a built package (`dist/`) and synced into consuming plugins' `node_modules` with `npm run sync:packages`.
