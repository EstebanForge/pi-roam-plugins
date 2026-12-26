# Session Auto Name

Names a session from its first message with a small model call, ported from `@tangentyh/pi-auto-rename` (a fork of `@normful/pi-auto-name`).

Pi Roam already names a session from its first message, but mechanically: the first message text cut to 100 characters. This plugin replaces that name with a short semantic one.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-session-auto-name
```

## How it works

- After each answered run, a small Durable task counts the turn. On the first one it asks a model for a name from the first person message and, with the default `first-reply` trigger, the first assistant reply too; with `first-input` it uses only the user message (still at the end of the first answered run: Pi Roam's hooks create tasks after a run, not when the input arrives).
- The rename happens only while the session still carries Pi Roam's mechanical first-message name. Any other name (a person's or the agent's) is left alone.
- With `reRenameEveryNTurns` above 0, every Nth answered run re-names from the recent user messages, but only a name this plugin set itself.
- The rename goes through the session's own Workspace `rename` tick, the same one the built-in `rename` tool uses, as the session's agents.
- The model reply is cleaned before use: one line, no labels, quotes, code fences or trailing punctuation, control characters collapsed, capped at `maxLength` (surrogate-safe). For `slug`, lowercase words joined by hyphens.
- Model calls use `completeSimple` (2048 tokens, no cache retention, 15 s timeout per attempt), the configured `thinking` level when not `off`, two attempts on failure or empty output. The naming task is a child of the answered run, so a slow provider holds the conversation busy up to about 30 s before a queued message runs. The call is not counted in Pi Roam's usage accounting.
- A first naming that fails (model error, refused rename) is retried on the next answered run, up to three attempts; a name chosen by someone in the meantime settles the session without a rename.
- The session name is re-read right before the rename, so a manual rename made while the model was answering stays.
- A conversation whose first message is not from a person (plugin input, recall block) is not named.

## `/name` in chat

Type `/name my name here` as a chat message to rename the session at once: the text after `/name` (whitespace collapsed, control characters dropped, at most 200 characters) becomes the session name through the same Workspace `rename` tick. The request for that turn carries only a one-line note (no system prompt, no history), so the model answers a short confirmation for a few tokens instead of reading the whole conversation; the `/name` message stays in the transcript. Pi Roam's plugin API has no hook to swallow a chat message before the run, so that one tiny model call remains (a zero-call `/name` would live in Pi Roam's composer beside `/compact`). It works whatever the `enabled` switch says, and the name it sets is a person's name, so automatic naming never overwrites it. `/name` with no text, or a message where `/name` is not the whole text, is sent as a normal message. The rename runs as the session's agents (the Workspace Rename tick), so a person who may send messages in the session can rename it through `/name`.

## Settings

A native Pi Roam settings thing (`Session auto name`, seeded at the Root workspace, `override`):

| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Name the session with a small model call |
| `trigger` | `first-reply` | `first-reply` sends the first user message and the assistant's reply; `first-input` sends only the user message |
| `model` | empty | Naming model as `provider/id`; empty uses the session's model |
| `thinking` | `off` | Reasoning effort for the naming call (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) |
| `style` | `natural` | `natural` title, `slug` (kebab-case), or `topic-project` (`<topic>｜<project>`) |
| `language` | `en` | BCP-47 tag of the name's language |
| `reRenameEveryNTurns` | `0` | Re-name every N answered runs (0 = never; only a name this plugin set) |
| `maxLength` | `100` | Most characters in the generated name (1-200) |

## Not carried from the pi extension

Terminal surfaces (tmux window, herdr pane/tab, zellij pane/tab), the separate window name, the startup greeting line, the footer naming cost, the `/auto-rename` command, sibling-session name dedup, locales other than the language directive, and the TUI-only mode gates.

## Development

```sh
npm run check
npm test
```
