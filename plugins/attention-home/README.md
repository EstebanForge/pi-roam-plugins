# Attention home

A global home app for Pi Roam that brings pending Inbox requests and cross-project sessions onto one startup screen.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-attention-home
```

## What it shows

- **New session**: toggles Pi Roam's `StartComposer` inline so you can start a quick chat in any place without leaving home.
- **Needs you**: live actionable `RequestInbox` items (approvals and questions). Clicking an item opens it in Coding's Inbox.
- **Active**: sessions across all projects whose attention is `failed` or `working`, sorted by newest activity.
- **Unread**: sessions whose `answeredAt` is newer than your `ReadAt` mark (excluding sessions already in Active).
- **Recent**: all other sessions across all projects, sorted by newest activity and paged with `Load more`.

Clicking any session opens it in Coding (`pi.coding.app`).

## Use as startup screen

1. Install or reload this plugin in Pi Roam.
2. Open **Settings > Preferences > This Pi > Start app**.
3. Pick **Attention home**.
