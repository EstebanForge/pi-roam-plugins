# pi-roam-plugins

Monorepo of Pi Roam plugins. Each folder in `plugins/` is both a standalone npm package and a Pi Roam plugin (`plugin.json`, `plugin.ts`, `contract.ts`, facets, `test/`).

## Layout

- `package.json` defines npm workspaces (`plugins/*`) and `"chord": { "plugins": ["plugins/*"] }` so Pi Roam discovers every plugin from the repo root.
- `@earendil-works/pi-roam` is always a `peerDependency` and `devDependency`, never a runtime `dependency`.
- All TypeScript uses `allowImportingTsExtensions`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` (no enums, no parameter properties).

## Commands

```sh
npm run check --workspace=plugins/antigravity
npm run test --workspace=plugins/antigravity
npm run verify
```

## Security & Gotchas

- Never commit secrets, sign-in links, home paths, or session IDs.
- ACP child processes must spawn detached on POSIX and be killed via process group (`killAgyTree`) on teardown.
- `pi-roam` ships its own Node `v26.15.1` inside its install dir; if the system Node is older than `26.15.1`, tests can run via the bundled binary or after upgrading Node.
