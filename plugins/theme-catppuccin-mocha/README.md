# Theme: Catppuccin Mocha

Applies the Catppuccin Mocha palette to Pi Roam dark mode. Light mode and core Pi Roam files stay untouched.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-theme-catppuccin-mocha
```

From this repository root, Pi Roam discovers `plugins/theme-catppuccin-mocha` automatically via the `chord.plugins` workspace config. Toggle the plugin on or off from the Plugins page.

## What it changes

- Injects dark-mode Elanor primitive and semantic token overrides via `PageHeadScripts` (`when: "always"`) and `document.adoptedStyleSheets`.
- Uses `adoptedStyleSheets` so overrides pass Pi Roam's `style-src 'self'` CSP and win after `/tokens.css` before first paint with no flash.
- Maps the browser `theme-color` meta tag for dark mode from `#1b1b1b` to `#1e1e2e` (Mocha Base), including when chrome updates the tag later.
- Sets `--semantic-color-text-on-primary-fill` and `--semantic-color-icon-on-selected-fill` to `#11111b` (Mocha Crust) for high contrast on bright Mocha accent fills.

