# Catppuccin Mocha

Applies the Catppuccin Mocha palette to Pi Roam dark mode, with the Eforge layout and icons (adapted from Tanishq Kancharla's Pi Roam theme, MIT, see `LICENSE-UPSTREAM`) in both schemes. Light mode keeps Pi Roam's own colors, and both schemes keep Pi Roam's default typography.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-theme-catppuccin-mocha
```

From this repository root, Pi Roam discovers `plugins/theme-catppuccin-mocha` automatically via the `chord.plugins` workspace config. Toggle the plugin on or off from the Plugins page.

## What it changes

### Colors (dark only)

- Injects dark-mode Elanor primitive and semantic token overrides via `PageHeadScripts` (`when: "always"`) and `document.adoptedStyleSheets`.
- Uses `adoptedStyleSheets` so overrides pass Pi Roam's `style-src 'self'` CSP and win after `/tokens.css` before first paint with no flash.
- Maps the browser `theme-color` meta tag for dark mode from `#1b1b1b` to `#1e1e2e` (Mocha Base), including when chrome updates the tag later.
- Sets `--semantic-color-text-on-primary-fill` and `--semantic-color-icon-on-selected-fill` to `#11111b` (Mocha Crust) for high contrast on bright Mocha accent fills.
- Defines Eforge's color names (`--eforge-bg-app`, `--eforge-bg-element`, `--eforge-bg-panel`, `--eforge-gray*`, `--eforge-accent*`, `--eforge-code-*`, borders, shadows) from Mocha in dark mode.

### Shapes and icons (both schemes)

- `eforge.module.css`, `controls.module.css`, `shell.module.css`, `tabs.module.css`, `surfaces.module.css`, `details.module.css`: spacing, radii, control sizes and surfaces, routed through Pi Roam's default typography tokens.
- `eforge-colors.module.css`: maps Eforge's color names onto Pi's own tokens in light mode, so light keeps Pi's colors with Eforge's layout.
- `icons.module.css` + `icons.ts`: SVG masks swapped in over Elanor's icons by matching the icon's own path data, installed as `--tk-eforge-*` custom properties on the root.

## What it does not do

The upstream theme's JavaScript behavior layer is not included: no grouped activity runs, animated working mark, attachment tray, media or thought previews, link previews, tooltips, copy-link toast, send/session motion, or PWA and phone-keyboard handling. Pi Roam's own behavior is what you get.

## Maintenance notes

The stylesheets here match Elanor's CSS-module class names by substring (`[class*="composer-module_scroll__"]`) and Pi Roam's `data-*` attributes. A rename upstream makes a rule stop matching; nothing errors and no data is touched.

## Licenses

- Catppuccin palette: MIT (`LICENSE`)
- Layout styles and icons adapted from Tanishq Kancharla: MIT (`LICENSE-UPSTREAM`)
