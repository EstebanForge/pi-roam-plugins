# Asana

Asana Work Graph tools that act as you, ported from `@estebanforge/pi-asana-me` to Pi Roam.

## Tools

20 tools: `asana_search_objects`, `asana_get_me`, `asana_get_my_tasks`, `asana_get_task`, `asana_get_task_description`, `asana_get_tasks`, `asana_get_project`, `asana_get_projects`, `asana_get_status_overview`, `asana_create_tasks`, `asana_update_tasks`, `asana_get_custom_fields`, `asana_set_custom_fields`, `asana_batch_set_custom_fields`, `asana_add_comment`, `asana_update_comment`, `asana_get_comment`, `asana_get_task_comments`, `asana_list_attachments`, `asana_download_attachment`.

Write tools ask a person for approval on a card under the call (or in the Inbox) before they run: the call parks until the person answers yes or no, and a declined or expired request refuses the write.

## Setup

Set `ASANA_ACCESS_TOKEN` (a personal access token) in the environment of the machine Pi Roam's server runs on.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-asana-me
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/asana-me
```

## Development

```sh
npm run check
npm test
```
