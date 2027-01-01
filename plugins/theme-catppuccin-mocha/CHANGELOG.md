# Changelog

## [0.2.2] - 2027-01-01

### Changed

- Removed all upstream naming from the plugin: CSS custom properties now use the `eforge` prefix (`--eforge-*`, `--tk-eforge-*`), the icon attribute is `data-tk-eforge-icons`, the stylesheets are `eforge.module.css` and `eforge-colors.module.css`, and the plugin title is "Catppuccin Mocha".
- The composer's inner padding grows about 15% (`--eforge-composer-inset` 9px to 10.5px), so the text and controls sit further from its edge.

### Fixed

- The sidebar's Archive fold shows again, so old chats can be opened.

## [0.2.1] - 2027-01-01

### Fixed

- The dictation button sits 8px clear of Send in the composer, so a tap between them misses both.

## [0.2.0] - 2026-12-31

- Adds the Eforge layout and icons (adapted from Tanishq Kancharla's Pi Roam theme, MIT) over the Catppuccin Mocha palette: `eforge.module.css`, `controls.module.css`, `shell.module.css`, `tabs.module.css`, `surfaces.module.css`, `details.module.css`, `icons.module.css`, and the icon masks.
- Keeps Pi Roam's default typography (`Niphra` families and size scale) instead of bundling Commit Mono.
- Maps Eforge's color names (`--eforge-bg-*`, `--eforge-gray*`, `--eforge-accent*`, `--eforge-code-*`, borders and shadows) onto Mocha in dark mode at higher specificity than the light bridge, and onto Pi's own tokens in light mode.
- Scopes sidebar active highlight to the direct row line containing `aria-current="page"`, aligns the top-bar account trigger with the inset floating panel edge, and raises the dark-mode composer surface (`#1e1e2e`) with a soft drop shadow.

## [0.1.0] - 2026-12-25

- Initial Catppuccin Mocha dark theme plugin using `PageHeadScripts` and `document.adoptedStyleSheets`.
- Covers all dark-mode Elanor primitive color ramps, raw `oklch` alpha/halo tokens, primary-fill contrast tokens, and browser `theme-color` sync (`#1e1e2e`).
