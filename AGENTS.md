# pi-roam-plugins

Monorepo of Pi Roam plugins. Each folder in `plugins/` is both a standalone npm package (`@estebanforge/pi-roam-<name>`) and a Pi Roam plugin (`plugin.json`, `plugin.ts`, `contract.ts`, facets, `test/`).

## Layout

- `package.json` defines npm workspaces (`plugins/*`) and `"chord": { "plugins": ["plugins/*"] }` so Pi Roam discovers every plugin from the repo root.
- npm packages use the `@estebanforge/pi-roam-<name>` scope so users can install a single plugin (`pi-roam plugin install npm:@estebanforge/pi-roam-<name>`) without pulling the whole monorepo.
- `@earendil-works/pi-roam` is always a `peerDependency` and `devDependency`, never a runtime `dependency`.
- All TypeScript uses `allowImportingTsExtensions`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` (no enums, no parameter properties).
- `files` in each plugin `package.json` stays minimal (runtime files, `plugin.json`, `CHANGELOG.md`). Never ship `test/`, `tsconfig.json`, or `biome.json` in a tarball.

## Commands

```sh
npm run check --workspace=plugins/<name>
npm run test --workspace=plugins/<name>
npm run verify
```

## Release cycle

- Versions are per-package: a plugin's version moves only when that plugin releases. Package names (`@estebanforge/pi-roam-<name>`) and Pi Roam plugin names (`plugin.json` `name`) are permanent public contracts with existing installs; never rename or re-scope after publish.
- Changelogs are hand-maintained per plugin: while developing, accumulate entries under `## [Unreleased]`. Before releasing, stamp that heading to the exact target version (using `## [X.Y.Z]` or `## [X.Y.Z] - YYYY-MM-DD`, which Pi Roam's `changelogSince` and `pi-roam plugin check .` expect). Do not leave entries under `[Unreleased]` or ship a version without a section.
- Peer dependency floors must match a real published version of `@earendil-works/pi-roam` that includes every imported API. When a plugin starts using a newer Pi Roam API, bump both `peerDependencies` and `devDependencies` in the same change.
- **Publishing to npm is human-triggered** (npm requires interactive 2FA/OTP). Agents prepare everything up to the publish command and never run `npm publish` unattended.

### Release checklist (per plugin)

1. Verify clean tree (`git status --porcelain` empty) and that the target version is not already on npm (`npm view @estebanforge/pi-roam-<name>@<version> version`).
2. Run verification for the plugin:
   ```sh
   npm run check --workspace=plugins/<name>
   npm run test --workspace=plugins/<name>
   ```
3. Stamp `plugins/<name>/CHANGELOG.md` from `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and bump `version` in `plugins/<name>/package.json` (and `plugin.json` if it pins a version).
4. Inspect the tarball:
   ```sh
   npm pack --dry-run --workspace=plugins/<name>
   ```
   Confirm no `test/`, dev configs, secrets, or local paths are included.
5. Commit as `chore(release): <name> X.Y.Z`, tag as `<name>@X.Y.Z`, and push commit + tag to `origin`.
6. **Human step:** run from the plugin directory (completes interactive 2FA/browser auth):
   ```sh
   cd plugins/<name> && npm publish --access public
   ```
7. Confirm install source resolves on npm:
   ```sh
   npm view @estebanforge/pi-roam-<name> version
   ```

## Security & Gotchas

- Never commit secrets, sign-in links, home paths, or session IDs.
- ACP child processes must spawn detached on POSIX and be killed via process group (`killAgyTree`) on teardown.
- `pi-roam` ships its own Node `v26.15.1` inside its install dir; if the system Node is older than `26.15.1`, tests can run via the bundled binary or after upgrading Node.
