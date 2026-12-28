# Changelog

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
