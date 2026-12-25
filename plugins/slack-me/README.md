# Slack

Slack tools that act as you, ported from `@estebanforge/pi-slack-me` to Pi Roam.

The tools talk to the Slack Web API with your user token (`SLACK_USER_TOKEN`, `xoxp-...`), so they read and post exactly what your Slack account can, including DMs and private channels you are a member of.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-slack-me
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/slack-me
```

## Tools

- `slack_list_channels`: conversations you are in (channels, private channels, DMs, groups).
- `slack_read_messages`: recent messages in a conversation.
- `slack_read_thread`: replies in a thread.
- `slack_search`: full-text search across the workspace.
- `slack_download_file`: download a file referenced in a message and return its local path.
- `slack_post_message`, `slack_update_message`, `slack_delete_message`: write as you.

Write tools ask a person for approval on a card under the call (or in the Inbox) before they run: the call parks until the person answers yes or no, and a declined or expired request refuses the write.

## Setup

Set `SLACK_USER_TOKEN` in the environment of the machine Pi Roam's server runs on. It is read from the process environment of the worker, so it must be set where the server starts (your shell profile).

## Development

```sh
npm run check
npm test
```
