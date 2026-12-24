# Ask User Question

A structured questionnaire the model puts to a person when it would otherwise guess, ported from `@juicesharp/rpiv-ask-user-question`.

## Tool

`ask_user_question(questions)` with 1-4 questions, each carrying:

- `question`: the complete question, ending with a question mark.
- `header`: a chip label, max 16 characters.
- `options`: 2-4 options with `label` (max 60 characters) and `description`; a single-select option may carry a markdown `preview` shown beside the options.
- `multiSelect`: optional, default false.

The person answers on a request card under the call (or in the Inbox): pick options, type a custom answer in the "Type something." field, add a per-question note, a global note, then Submit answers or Cancel. Partial submissions are allowed and reported to the model as `unanswered`. The call parks until the person answers; the answer comes back as the upstream envelope (`User has answered your questions: "Q"="A". ...`), or `User declined to answer questions` on cancel, expiry or an empty submit.

Validation follows upstream: `no_questions`, `too_many_questions`, `duplicate_question`, `empty_options`, `reserved_label` (`Other`, `Type something.`, `Next`), `duplicate_option_label`. A rejected call returns the decline text with `error` in its details.

## Not carried from the pi extension

The terminal dialog and its keys (`n`, `Ctrl+G`, `Ctrl+]`, `PageUp`/`PageDown`), locales other than English, RPC/ACP host fallbacks, the terminal BEL, the `rpiv:ask-user:*` event bus, and the blocked program status.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-ask-user-question
```

## Development

```sh
npm run check
npm test
```
