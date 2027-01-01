# Better archive

An Archive link in the Coding sidebar that opens archived chats as a list of cards, instead of loading them into the sidebar fold.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-better-archive
```

## What it does

- **Archive link**: replaces the built-in Archive fold in Coding's rail (`CodingRailSections`, body, order 90). The built-in fold is hidden by a stylesheet this plugin injects, so turning the plugin off brings it back.
- **Archive board**: the seeded `estebanforge.betterarchive.board` thing, opened inside Coding's frame so the real sidebar stays. It lists archived workspaces below Pi, newest archived first, a page at a time (`useArchived`), as cards with the name, its place, when it was archived, Restore (restores and opens it) and Delete (confirmed).
- **Load more**: the list is paged; the button asks for the next page.
