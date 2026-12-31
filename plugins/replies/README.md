# Replies

After each answer, shows the best next steps as pills above the message box.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-replies
```

From this repository root, Pi Roam discovers `plugins/replies` automatically via the `chord.plugins` workspace config. Toggle the plugin on or off from the Plugins page.

## What it does

- **Words** have a send arrow. They are what you will likely say next, and a press sends them.
- **Actions** have their own icon. A press does them at once, with no message and no model.

**Hold** a word pill to edit it in the message box first. With a mouse, you can also press its arrow, which turns into a pencil.

The best pill comes first. The row scrolls sideways and goes away when the agent starts working.

**Paste** comes before them all while something new is copied, also when there is nothing else to offer. The Android app tells what is copied; Chrome does once you allow it to see the clipboard, which it asks the
first time you paste on the page by hand. Safari and Firefox can't tell, so it isn't offered there.

| Action | Does |
| --- | --- |
| Paste | pastes what you copied into the box. It comes first, while something new is copied |
| Archive | puts the finished session away, with Undo |
| See changes | opens Pi's Changes |
| Open Report.md | opens the file the answer names |
| Next: Export | opens your session that has waited longest: a question or failure first, then an unseen answer |

A finished session has one last step: a plugin's while it has one, else Archive. Archive shows unless a plugin holds the session.

An action shows only when it can be done now. Nothing offers to end a session while a question, request or failure is open.

A **highlight** marks the words that matter most in the latest answer: its question, a problem or the result. Not every answer
has one.

If an answer brings its own next steps, as drawn answers from [Visuals](../visuals) often do, those show here and no model is
asked. While an answer waits for you to fill in a form or choose, nothing shows here.

## Turn it off for one conversation

In Coding's sidebar, open the conversation's menu (**…** or right click) and press **Suggested replies**. Or tell the agent "turn
off suggested replies". The same turns them back on.

- It hides the pills, the highlight and an answer's own next steps. Forms and choices stay.
- The choice is yours alone, for that conversation, on all your devices.
- No model is asked if nobody there wants replies. Answers given in that time get none later.

To stop it everywhere, turn the plugin off on the Plugins page.

## How it works

After each answer in a session's main conversation, the session's worker sends one request to a **cheap model**. It returns up
to four replies and the words to mark. The model is the cheapest priced one from the session's own provider, so the chat goes to
no other company. If none is cheaper, or the provider has custom settings, it uses the session's model.

- **It reads** your messages and the agent's final answers, newest first, up to about 24,000 characters. It also gets the
  agent's tool names, the session's name, and what other plugins say about the session. It doesn't get tool calls, files,
  subagents' text or your other sessions.
- **Actions** are picked by id from those that fit now. The server checks each one again when the row shows, when you come back
  and when you press. The plugin, not the model, blocks ending a session while something is open.
- **Next** is worked out on your own page, from the sessions you may see.
- **Cost:** one extra request per answer, also in sessions nobody has open. It is added to the session's total.
- If the request fails, there are no pills and the error is in the server log. If the model misquotes the answer, nothing is
  marked.
- Replies are kept with the session. Only people who may write there see them.

## For other plugins

Copy the declaration you need. While this plugin is off, nothing reads it.

| | File | What to contribute |
| --- | --- | --- |
| `SessionLines` | `contract.server.ts`, server | `{ lines(session, ctx) }`: plain sentences about where a session stands, for the model |
| `SessionActions` | `contract.server.ts`, server | A list of `{ id, says, ends?, idle?, fits(session, ctx) }`. `says` tells the model when it is the next step, `fits` whether it can be done now. `ends`: the last step of finished work, in place of Archive while it fits. `idle`: only while nothing works there |
| `PillAction` | `contract.web.ts`, page | The button for the same `id`: `{ id, title, icon, use(where) }`. Add it to Pi's `Components` with `offered` |
| `ArchiveHolds` | `contract.server.ts`, server | `{ holds(session, ctx) }`: whether the session must stay out of the Archive: work left behind, or not over yet. Archive asks everyone and knows no one |
| `OffAtFirst` | `contract.server.ts`, server | A live list of `{ session }` where replies start off |
| `AnswerOffers` | `contract.worker.ts`, session worker | `{ offers(answer) }`: an answer's own next steps (`steps`), and whether it waits for the person (`asks`) |

- **`PillAction.use`** is a hook. It returns `run`, or an `href` for a page outside Pi. Return `undefined` if it can't be done, or
  "wait" until you know. `run` may return words to show and an Undo, or, where
  something is in the way, `stuck` with `ask`: the pill then says that and Fix it, and a press asks the agent. `archives` means the session goes to the Archive afterwards.
- **Actions must be safe:** nothing that can't be undone, costs money or reaches other people, unless it opens something that
  asks first.
- **`data-replies-next-steps`** says where an answer's own next steps show. Only this plugin sets it, and the nearest one counts.
  `"taken"` on a conversation (`[data-transcript]`): leave them out of the answers. `"left"` on an answer, or no attribute: show
  them there.
- **`--replies-row`** on the message field's foot (`[data-main-foot]`) sets the height of the row and of Pi's icons beside it.

## Develop

From the repository's top: `npm run check --workspace=plugins/replies`, `npm test --workspace=plugins/replies`.
`REPLIES_SHOTS=<folder>` keeps the browser test's screenshots.
