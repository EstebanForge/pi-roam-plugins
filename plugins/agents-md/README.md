# Agents MD

Injects nested `AGENTS.md` files into read results of Pi Roam.

Pi Roam reads `AGENTS.md` files from `~/.config/pi` and from the working folder and its parents. Files in folders below the working folder are not read. This plugin fills that gap.

## Install

On the machine your Pi runs on, while it runs:

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-agents-md
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/agents-md
```

## Nested AGENTS.md on read

A port of the `pi-nested-agents-md` coding-agent extension to Pi Roam's tool hooks. When the `read` tool reads a file below the working folder, the `AGENTS.md` files of the folders between the file's folder and the working folder are appended to the read result.

- Walk-up discovery: from the read file's folder up to the working folder. The working folder's own `AGENTS.md` is skipped (Pi Roam already reads it into the prompt).
- Outermost first: higher folders' files come before the nearer ones.
- Once per conversation: a folder's file is injected once, until the conversation is compacted (the cache clears then).
- Containment: the file must resolve inside the working folder. A symlink escaping it, or a sibling folder sharing a name prefix, gets nothing.
- Format: `[Directory Context: <path>]` then the file's text, as the pi extension writes it.
- Limits: 32 KiB per file, 128 KiB per read, cut on a UTF-8 code point boundary with a truncation notice.
- Scope: only direct `read` calls with a text result; errors, image reads and nested calls from code-mode scripts are left alone. Reading an `AGENTS.md` file itself injects its ancestors, not itself.

No UI, slash command or flag: the plugin's own on/off switch replaces `--no-nested-agents`.

## Development

```sh
npm run check
npm test
```
