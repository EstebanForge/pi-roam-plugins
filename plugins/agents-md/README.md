# Agents MD

Reads the agent-home `AGENTS.md` (`~/.agents/AGENTS.md`) into the agents' prompt of Pi Roam, and injects nested `AGENTS.md` files into read results.

Pi Roam reads `AGENTS.md` files from `~/.config/pi` and from the working folder and its parents. Files in `~/.agents` are not read (only `~/.agents/skills` is), and files in folders below the working folder are not read either. This plugin fills both gaps.

## Agent-home file

An always-installed prompt section, `agents_home`, reads `~/.agents/AGENTS.md` on the server's machine and on the machine the session works on, at each request, so an edit reaches the next request.

- Folder: `~/.agents`, on the server's machine and on the session's machine (an identical file is kept once).
- Name: the first readable one of `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD` (Pi's own order).
- Format: tagged `<project_instructions path="...">` inside `<agents_home>`, the same shape Pi uses for its own AGENTS.md sections.
- No file: the section is left out.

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

## Install

On the machine your Pi runs on, while it runs:

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-agents-md
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/agents-md
```

## Development

```sh
npm run check
npm test
```
