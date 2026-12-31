# Artifacts

Agent-declared visual deliverables for a Pi Roam session — an `artifact` tool and an Artifacts side panel beside the transcript (like Files), with markdown, self-contained HTML, image slideshows and links — plus drawings and pictures in the agent's answers, merged in from the visual answers plugin.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-artifacts
```

## Artifacts

- **The tool.** The agent calls `artifact({ title, kind, ... })` once the deliverable is ready. `kind=markdown` takes the body inline (`content`); `kind=html` takes the path of an HTML file (`file`), self-contained by default or with `allowNetwork: true` to load https resources; `kind=images` takes screenshot paths (`files`, up to 12); `kind=url` takes an http(s) address (`url`). File paths are read on the session's machine, jailed to the session folder and the temp dir, capped at 4 MiB each, and images are typed by their magic bytes.
- **The artifact.** Each declaration writes a row in the plugin's own server store, belonging to the session it was declared in: its title, kind, markdown body, link address, stored file metadata and bytes. Artifacts are not things, so they never show as tabs in the session's "+" menu; two server contracts serve them to the session (`estebanforge.artifacts.api` for the list, declaring one and storing files; `estebanforge.artifacts.one` for one artifact's content and view address), admitted for a person present in the session (read) and the session's own worker (write). Artifacts declared before this release are moved into the store and their old things removed the first time a session's artifacts are served.
- **The panel.** The Artifacts tab is a side entry of the session view (offered in the pane "+" menus, like Files). Its general view is a list of artifact cards, newest first; opening one shows only that artifact (markdown rendered, HTML in a sandboxed frame, images as a slideshow, links in a new tab) under a header stripe with a Back button that returns to the card list. The selected artifact is in the address (`~side/estebanforge.artifacts.pane/<artifact>`), so the browser Back returns to the list too.
- **The view route.** `GET /x/estebanforge.artifacts/view/<workspace>/<artifact>/<ref>` serves a stored file to a person present in the session the artifact belongs to, through a signed address (an hour): HTML under `sandbox allow-scripts` and a strict CSP, images inline by their stored type.
- **Honesty guidance.** The tool description tells the agent to label invented or example data as Sample Data and estimates as Estimates, never as measured results.

## Drawings and pictures in answers

A fenced `openui-lang` block in the agent's answer becomes live cards, tables, charts, SVG drawings, forms and small tools, drawn in place by OpenUI's library (bundled in `openui/`, so installing the plugin installs none of OpenUI's packages). Buttons send what they stand for as the person's message; forms fold once sent; `Ask` steps go to `estebanforge.replies` as next steps when that plugin is on.

Pictures and short films are shown from lines of their own — `Checkout on a phone: \`shots/checkout.png\`` — up to three side by side, each large in Pi's viewer at a press. Paths are read with the viewer's own rights through Pi's Files; files made only for showing go in the session's uploads folder.

**Off by default.** The `Artifacts settings` thing (a settings thing, shown on the plugin's page under Settings) holds `drawInChat`. Off, the agent gets no drawing guide in its prompt and only declares artifacts; on, the guide is added and the agent may also draw in the chat. A change reaches the next request without a restart. Pictures in answers are always on.

## Limits

- Each stored file is at most 4 MiB (base64 over the store method); up to 12 files per artifact.
- HTML artifacts are self-contained by default: inline styles, scripts, images as data URIs, diagrams as inline SVG; no network references load (the CSP blocks them). With `allowNetwork: true` the page's CSP allows https for scripts, styles, images, fonts, media and fetch (a CDN library, remote assets), still in the opaque sandbox (no same-origin, so it cannot read Pi's data). Remote loads reveal the viewer's IP to those servers.
- `kind=url` only accepts absolute http(s) addresses.
- Drawings use only the library's parts, never the agent's own HTML or scripts. Use an HTML artifact or a Pi widget for a game.
