# Artifacts

Agent-declared visual deliverables for a Pi Roam session, ported from the pi-couch artifacts extension and ADR-0017: an `artifact` tool and an Artifacts side panel beside the transcript (like Files), with markdown, self-contained HTML, image slideshows and links.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-artifacts
```

## How it works

- **The tool.** The agent calls `artifact({ title, kind, ... })` once the deliverable is ready. `kind=markdown` takes the body inline (`content`); `kind=html` takes the path of an HTML file (`file`), self-contained by default or with `allowNetwork: true` to load https resources; `kind=images` takes screenshot paths (`files`, up to 12); `kind=url` takes an http(s) address (`url`). File paths are read on the session's machine, jailed to the session folder and the temp dir, capped at 4 MiB each, and images are typed by their magic bytes.
- **The artifact.** Each declaration makes an artifact thing in the session workspace (`estebanforge.artifacts.artifact`): its kind, markdown body, link address and stored file metadata. The bytes live in the plugin's own server store, keyed by the artifact, and are cleared when the thing is deleted.
- **The panel.** The Artifacts tab is a side entry of the session view (offered in the pane "+" menus, like Files). Its general view is a list of artifact cards, newest first; opening one shows only that artifact (markdown rendered, HTML in a sandboxed frame, images as a slideshow, links in a new tab) under a header stripe with a Back button that returns to the card list. The selected artifact is in the address (`~side/estebanforge.artifacts.pane/<artifact>`), so the browser Back returns to the list too.
- **The view route.** `GET /x/estebanforge.artifacts/view/<workspace>/<artifact>/<ref>` serves a stored file to a person with Read on the artifact through a signed address (an hour): HTML under `sandbox allow-scripts` and a strict CSP, images inline by their stored type.
- **Honesty guidance.** The tool description tells the agent to label invented or example data as Sample Data and estimates as Estimates, never as measured results.

## Limits

- Each stored file is at most 4 MiB (base64 over the thing method); up to 12 files per artifact.
- HTML artifacts are self-contained by default: inline styles, scripts, images as data URIs, diagrams as inline SVG; no network references load (the CSP blocks them). With `allowNetwork: true` the page's CSP allows https for scripts, styles, images, fonts, media and fetch (a CDN library, remote assets), still in the opaque sandbox (no same-origin, so it cannot read Pi's data). Remote loads reveal the viewer's IP to those servers.
- `kind=url` only accepts absolute http(s) addresses.
