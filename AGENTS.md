# pi-roam-plugins

Monorepo of Pi Roam plugins. Each folder in `plugins/` is both a standalone npm package (`@estebanforge/pi-roam-<name>`) and a Pi Roam plugin (`plugin.json`, `plugin.ts`, `contract.ts`, facets, `test/`).

## Layout

- `package.json` defines npm workspaces (`plugins/*`) and `"chord": { "plugins": ["plugins/*"] }` so Pi Roam discovers every plugin from the repo root.
- `packages/acp-core` (`@estebanforge/pi-roam-acp-core`, used by `claude-provider`, `antigravity-provider` and `codex-provider`), `packages/approval-core` (`@estebanforge/pi-roam-approval-core`, used by `git-me`, `asana-me`, `slack-me` and `atlassian-me`), `packages/session-core` (`@estebanforge/pi-roam-session-core`, the session folder and extension-tool bridge used by the tool plugins) and `packages/agy-models` (`@estebanforge/pi-roam-agy-models`, used by `antigravity-provider` and `ask-peer`) are shared published npm packages. They are not npm workspaces: the plugin build refuses dependencies resolved through a symlink. After editing either, run `npm run sync:packages` to build `dist/` and copy the built package into the repo's and each consuming plugin's `node_modules`. Their tests run with `npm run test:packages`.
- npm packages use the `@estebanforge/pi-roam-<name>` scope so users can install a single plugin (`pi-roam plugin install npm:@estebanforge/pi-roam-<name>`) without pulling the whole monorepo.
- `@earendil-works/pi-roam` is always a `peerDependency` and `devDependency`, never a runtime `dependency`.
- All TypeScript uses `allowImportingTsExtensions`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` (no enums, no parameter properties).
- `files` in each plugin `package.json` stays minimal (runtime files, `plugin.json`, `CHANGELOG.md`). Never ship `test/`, `tsconfig.json`, or `biome.json` in a tarball.

## UX checklist (panes and settings)

- **Host controls first.** Pi Roam: `TitleRow`, `RowList` (`CheckRow`, `PickRow`, `ValueRow`), `RowNote`, `SearchField`, `ConfirmPopover` / `ConfirmSheet`, `ErrorLine`, `NotAvailable`, `WorkingMark`. Elanor: `EmptyState`, `Button` (with `pending` for actions), `IconButton` with a translated `aria-label`, `Field.Root`, `Stack`, `Menu` / `Popover` wrappers. Build a local control only when the host has none.
- **Loading, empty and refused look different.** Loading uses `LoadingStatus` (the `WorkingMark` comet beside a translated label) or `Button pending`; never a blank pane. Empty is its own message (`EmptyState` or a translated line). Refused or unavailable uses `NotAvailable` / `ErrorLine` with the reason.
- **Review before sending.** A pane control that sends content to the agent shows a bounded preview (at most 4,000 UTF-16 code units, truncated marked) and an optional note first. Check access to the source and the conversation separately; use the pane's own session and conversation.
- **Read-only content is selectable.** Mark the content region `data-selectable` with `user-select: text`; keep buttons, inputs and toolbars outside it.
- **Keyboard and focus.** Escape closes menus, popovers and sheets and returns focus to the trigger; if the action removed the trigger, focus the next row or a heading. Test cancel, refusal, retry and repeated clicks while pending.
- **Tokens and themes.** Use Elanor semantic tokens (`--semantic-*`) only; check narrow and wide panes in light and dark schemes.
- **Shared source is copied, not depended on.** Code borrowed from another MIT repo (for example `rcarmo/pi-roam-plugins/shared/`) lives inside the consuming plugin with an attribution comment; never add it as a runtime dependency.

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
   For a provider plugin (`claude-provider`, `codex-provider`), run `npm run adapters:check` first: the pinned ACP adapter (`ADAPTER_VERSION`) must be the latest npm release, or the model list falls behind the CLI's (the Claude ACP 0.76.0 vs 0.120.1 case).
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
