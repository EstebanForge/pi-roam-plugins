# Changelog

## [0.2.0] - 2026-12-30

### Changed

- At a glance no longer clones the Coding sidebar. The app is now a shim that opens the seeded `estebanforge.ataglance.board` thing inside the Coding app, whose frame draws the real rail (Pinned, rail sections such as Quotas, things switch, foot, shared phone bar, swipe); the board thing's view renders the at-a-glance page in Coding's main area.
- Removed the hand-cloned rail drawer (`coding-rail-drawer.tsx`), its status/sort helpers and its translations.
- The board thing grants a `read` tick at Viewer, so the list (`useThings`) includes it for anyone present in Pi; the app shim shows an error instead of an endless loading state when no board row is listed, and resolves Pi's real workspace id for the redirect (the `PI_WORKSPACE` sentinel is empty and cannot be an address segment).

## [0.1.3] - 2026-12-27

### Changed

- `view-model.ts` is now the single derivation module for the page and the rail drawer: `railStatusOf` (the host `markOf` rule for rail children, replacing the drawer's local status rule), `sortRailChildren`, and `pageState` (grouping, filtering, counts, caught-up and issue flags); the views only render it.

## [0.1.2] - 2026-12-26

### Changed

- The session search uses Pi Roam's `SearchField` instead of a hand-rolled input, and loading sections show the labelled WorkingMark comet instead of plain text.

## [0.1.1] - 2026-12-26

### Changed

- Renamed the plugin from Attention home to At a glance: plugin name `estebanforge.attentionhome` to `estebanforge.ataglance`, package `@estebanforge/pi-roam-attention-home` to `@estebanforge/pi-roam-at-a-glance`, folder `plugins/attention-home` to `plugins/at-a-glance`, and app id `estebanforge.attentionhome.app` to `estebanforge.ataglance.app`. Re-pick the start app once in Settings > Preferences > This Pi > Start app.

## [0.1.0] - 2026-12-26

### Added

- Initial `estebanforge.attentionhome` app plugin: `Needs you` (`RequestInbox`), `Active` (`failed`/`working`), `Unread`, and `Recent` cross-project session lists, live search filter, deep links into Coding, and embedded `StartComposer` for quick chat.
