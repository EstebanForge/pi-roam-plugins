# Changelog

## [0.3.0] - 2026-12-31

### Added

- drawings and pictures in answers, merged in from the visual answers plugin (`estebanforge.visuals`), which never shipped and is removed. A fenced `openui-lang` block in an agent answer is drawn in place (cards, tables, charts, SVG, forms and live tools), and a paragraph of picture lines shows pictures and short films. Both use the same OpenUI library the plugin ships in `openui/`.
- the `Artifacts settings` thing: `drawInChat` (off by default) tells the agent it may draw in its answers. Off, the agent only declares artifacts and gets no drawing guide in its prompt; on, the guide is added and the agent may also draw in the chat. A setting change reaches the next request without a restart.
- `Ask` steps of a drawing are offered to `estebanforge.replies` as next steps, as the visual answers plugin did.

## [0.2.1] - 2026-12-30

### Changed

- the session-folder lookup comes from the shared session core (`@estebanforge/pi-roam-session-core`); a remote session is refused with the same wording.

## [0.2.0] - 2026-12-28

### Changed

- artifacts are no longer things in the session workspace: each declaration is a row in the plugin's own store, served by two server contracts (`estebanforge.artifacts.api` for the session's list, declaring one and storing files; `estebanforge.artifacts.one` for one artifact's content and view address) admitted for a person present in the session (read) and the session's own worker (write). Artifacts no longer show as separate tabs in the session's "+" menu (only the Artifacts side entry does), and no longer appear in the session's things list or "+ New…".
- the old `estebanforge.artifacts.artifact` thing kind stays registered with no `make` (nothing new is made of it) and serves the old things from the store, so artifacts declared before this change keep working until the adoption step moves them into the store and removes the old things the first time a session's artifacts are served. Their retirement then finds a registered kind instead of waiting for one.
- stored file refs now increase with time, so a file list reads in insertion order (image slideshows keep the order the agent passed).

### Removed

- the per-artifact thing face: artifacts no longer appear in the things lists or Settings, so there is no per-artifact Settings/Delete row; artifacts live with the session's store (removing the session does not clear them yet).

## [0.1.3] - 2026-12-27

### Fixed

- file reads refuse when the session folder or local machine cannot be resolved instead of falling back to the server's folder; missing paths are refused before the session lookup.
- the Send to Agent labels are exported from `messages.ts` so the shared component's `t` type checks.
- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.2] - 2026-12-27

### Changed

- artifact input validation lives in one module, `lib/artifacts.ts` (`validateArtifactInput`): the artifact tool maps its refusal code to a reply and the kind server throws `invalid` from the same refusal, so the rules cannot drift. The kind server now also enforces the http(s) address check and the markdown length cap.

## [0.1.1] - 2026-12-26

### Added

- Send to Agent control in the artifact viewer header: reviews a bounded snapshot (markdown/HTML body, link or image file names) plus an optional note, then sends it to the agent or posts it to chat (adapted from rcarmo/pi-roam-plugins shared/send-to-agent, MIT).
- Labelled loading status (the WorkingMark comet) while the artifact list, an artifact or a stored file loads, instead of a blank pane.

## [0.1.0] - 2026-12-26

### Added

- Initial `estebanforge.artifacts` plugin, ported from the pi-couch artifacts extension (ADR-0017): the direct `artifact` agent tool (markdown, html, images, url), the `estebanforge.artifacts.artifact` thing kind with a server store for stored bytes, the signed view route (HTML under `sandbox allow-scripts`, images inline by stored type), the Artifacts side panel (a list of artifact cards newest first; an opened artifact under a back header stripe: markdown, sandboxed HTML frame, image slideshow, link), the artifact tool's transcript row ("Open artifact: …" opens it in the pane), and HTML artifacts that can load https resources when declared with `allowNetwork: true` (strict CSP by default).
