# At a glance

A global at-a-glance app for Pi Roam that brings pending Inbox requests and cross-project sessions onto one startup screen.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-at-a-glance
```

## What it shows

- **New session**: toggles Pi Roam's `StartComposer` inline so you can start a quick chat in any place without leaving home.
- **Sidebar**: Coding's own rail (Pinned, rail sections, things switch, foot) around the page.
- **Needs you**: live actionable `RequestInbox` items (approvals and questions). Clicking an item opens it in Coding's Inbox.
- **Active**: sessions across all projects whose attention is `failed` or `working`, sorted by newest activity.
- **Unread**: sessions whose `answeredAt` is newer than your `ReadAt` mark (excluding sessions already in Active).
- **Recent**: all other sessions across all projects, sorted by newest activity and paged with `Load more`.

Clicking any session opens it in Coding (`pi.coding.app`).

## Use as startup screen

1. Install or reload this plugin in Pi Roam.
2. Open **Settings > Preferences > This Pi > Start app**.
3. Pick **At a glance**.

The app opens the plugin's seeded **At a glance** thing inside the Coding app, so the page sits beside Coding's real sidebar and phone drawer instead of a copy.
