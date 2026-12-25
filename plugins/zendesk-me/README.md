# Zendesk

Zendesk Support read tools, ported from `@estebanforge/pi-zendesk-me` to Pi Roam.

Read-only: tickets, comments, search, users, organizations, saved views and attachment downloads, over a Zendesk OAuth client (client-credentials grant).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-zendesk-me
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/zendesk-me
```

## Setup

Set `ZENDESK_SUBDOMAIN`, `ZENDESK_CLIENT_ID` and `ZENDESK_CLIENT_SECRET` in the environment of the machine Pi Roam's server runs on. Tokens are fetched and cached by the plugin.

## Development

```sh
npm run check
npm test
```
