# Theme: Maui

Maui colors, typography, icons and control styling for Pi Roam. Light and dark follow Appearance; text scales with Pi Roam's own zoom.

This is a styling-only fork of [pi-roam-maui](https://github.com/tanishqkancharla/pi-roam-maui) (MIT). It keeps the CSS, the Commit Mono face and the icon masks, and leaves out the upstream plugin's JavaScript behavior layer, so nothing on the page is observed or rewritten at runtime.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-theme-maui
```

From this repository root, Pi Roam discovers `plugins/theme-maui` automatically via the `chord.plugins` workspace config. Toggle the plugin on or off from the Plugins page.

## What it changes

- `maui.module.css`: the `--maui-*` palette and type scale, and the `--semantic-*` / `--primitive-*` token overrides that Elanor reads.
- `controls.module.css`, `shell.module.css`, `tabs.module.css`, `surfaces.module.css`, `details.module.css`: control sizes, radii, borders, spacing and surfaces.
- `icons.module.css` + `icons.ts`: SVG masks swapped in over Elanor's icons by matching the icon's own path data, installed as `--tk-maui-*` custom properties on the root.
- `fonts.ts`: Commit Mono (SIL OFL 1.1), loaded as a `FontFace` for code and the mono token.

## What it does not do

The upstream plugin also patches the live page: it groups consecutive activity runs, animates the working mark, adds an attachment tray and image previews, a thought preview, link previews, tooltip timing, a copy-link toast, send/session motion, and installed-PWA and phone-keyboard handling. None of that is here. Pi Roam's own behavior is what you get.

## Maintenance notes

The CSS matches Elanor's CSS-module class names by substring (`[class*="composer-module_scroll__"]`) and Pi Roam's `data-*` attributes. A rename upstream makes a rule stop matching; nothing errors and no data is touched. Colors, tokens and the font are the stable part.

## Licenses

- Theme styles and icons: MIT (`LICENSE-Maui`)
- Commit Mono: SIL OFL 1.1 (`OFL.txt`)
