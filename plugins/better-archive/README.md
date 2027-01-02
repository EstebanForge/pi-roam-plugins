# Better archive

An Archive link in the Coding sidebar that opens archived chats as a list of cards, instead of loading them into the sidebar fold.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-better-archive
```

## What it does

- **Archive link**: replaces the built-in Archive fold in Coding's rail (`CodingRailSections`, body, order 90). It draws the seeded board thing's own rail row (`RailRowView`), so it carries the thing's ⋯ menu (Rename, Open settings). The built-in fold and the board's top content row in the places list are hidden by stylesheets this plugin injects, so turning the plugin off brings the fold back.
- **Archive board**: the seeded `estebanforge.betterarchive.board` thing, opened inside Coding's frame so the real sidebar stays. It lists archived workspaces below Pi, newest archived first, a page at a time (`useArchived`), as cards with the name, its place, when it was archived, Restore (restores and opens it) and Delete (confirmed).
- **Load more**: the list is paged; the button asks for the next page.
