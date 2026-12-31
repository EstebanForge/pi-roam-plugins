# Visual answers

Lets the agent answer with tables, charts, drawings, forms and small working tools, using OpenUI's Intelligent UI. It can also show
pictures and short films in its answer.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-visuals
```

From this repository root, Pi Roam discovers `plugins/visuals` automatically via the `chord.plugins` workspace config. Toggle the plugin on or off from the Plugins page.

## What it does

There is nothing to turn on. An answer starts with words, and anything that suits a drawing appears below while it is written. Short
replies stay as words. Ask for plain text if you want only that.

- **Buttons** send what they stand for as your message, or open a note, document or thread in Pi.
- **Forms** send your answers as a message, then fold up. **Revise** opens one again, as you left it on this device.
- **Choices** shrink to the one you picked. **Revise** brings the others back.
- **Next steps** show above the message box with [Replies](../replies), otherwise as buttons in the answer.
- **Sessions** an answer names are cards that open them. Each says by itself how its session is now: working, needs you, new answer,
  failed.
- **Tools** work on the spot without the agent: calculators, checklists, guides, timers, copy buttons.
- **Copy** copies the answer as written, with the drawing as its source.

Drawings follow Pi's theme, light or dark. One that can't be drawn shows its source.

## Pictures and films

Ask "show me", or for a screenshot. The agent writes a line with a label and the file's path:

```md
Before: `shots/before.png`
After: `shots/after.png`
```

Up to three stand side by side. Press one to see it full screen, and swipe for the next. A film plays without sound at the first
press, and opens large with sound at the second. Paths inside lists, tables or sentences stay as text.

- **Formats:** PNG, JPEG, WebP and GIF up to 20 MB, MP4 and WebM up to 200 MB, if your browser plays them. No web addresses, SVG,
  HTML, hidden files, or paths that start with `~`.
- **Access:** files are read with the viewer's own rights. Someone who can only read the session sees files in its folder and
  uploads, and "Not yours to open" for others.
- **Errors** show as one quiet line: file gone, too large, can't be shown, machine offline.
- **Nothing is copied.** If the file changes or goes, so does the picture in the old answer. The agent is told to save pictures made
  only for showing in the session's uploads folder, under a new name. Pi never clears that folder.

## Cost

The instructions add about 3,500 tokens to each session's prompt, plus 150 for pictures. After the first request they come from the
provider's cache. Only the main conversation gets them, not subagents.

The library adds 1.5 MB of script to every page (`openui/library.js`), as a plugin can't load code later. Formulas and code colors
use Pi's own, which load at the first one; icons are the set in `openui/icons.ts`.

## How it works

**The prompt.** `worker.ts` adds the `visual_answers` section: one page of guidance (`guide.ts`) and the signature of every part.
Keep it short; models lay things out well without many rules. Before adding a rule, try without it. `npm run openui` rebuilds it.

**Drawings.** Pi has no slot for plugins inside an answer. So the page finds code blocks that begin with `root = Col(` (`places.ts`)
and draws inside them. With the plugin off you see the code.

**Look.** `theme.ts` gives OpenUI Pi's tokens. `parts.module.css` covers the rest. The button is Pi's own (`openui/button.tsx`). After a
change, check every part in light and dark with `VISUALS_SHOTS=<folder>`.

**Forms** use the field labels in the message (`fieldsOf` in `source.ts`).

**Next steps** go to `estebanforge.replies` through its `AnswerOffers` (`offers.ts`). If `data-replies-next-steps` says that plugin
shows them, the drawing leaves them out (`visuals.module.css`).

**Pictures.** `shown-places.ts` finds paragraphs where `shown.ts` accepts every line, and `shown.tsx` draws them, using Pi's Files,
viewer and sheets. Files are checked while the answer is being written, so a picture has its size from the start.

**The library** is in `openui/`. `make.ts` bundles it into `library.js`, so installing the plugin installs no packages. It patches a
few places, each named there. For example, Pi's page blocks `<style>` tags, so styles go through `sheet.ts`; `Math` and `Code` are
Pi's `Formula` and `CodeBlock`, so KaTeX and Shiki aren't bundled; and only the icons of `icons.ts` are, not all of lucide. `own.ts` removes parts the page can't load (`Image`, `YouTube`, `HtmlView`) and adds `Choices`, `Ask`,
`SessionCard` and copying. What a session's card looks like is the page's (`session-card.tsx`), so it changes without a rebuild.

To update OpenUI: change its version in `package.json`, install, and run `npm run openui`. It stops if a place to patch is gone.

**Limits.** Drawings use only the library's parts, never the agent's own HTML or scripts. Use a Pi widget for a game. Links open web
addresses, or things in Pi (`pi:<place>/<thing>`) that you may see. Pictures from the web don't load.

To stop it, turn the plugin off on the Plugins page.

## Third-party code

`openui/library.js` bundles [OpenUI](https://github.com/thesysdev/openui) (MIT, Thesys Inc.) and its dependencies; see `THIRD_PARTY.md`.

## Develop

From the repository's top: `npm install`, `npm run check --workspace=plugins/visuals`, `npm test --workspace=plugins/visuals`.
`VISUALS_SHOTS=<folder>` keeps screenshots.
