# Git Me

Git and GitHub tools that act as you, ported from `@estebanforge/pi-git-me` to Pi Roam.

## Tools

Read: `git_status`, `git_diff`, `git_log`, `git_current_branch`, `git_pr_info`.
Write: `git_commit`, `git_pr_upsert`, `git_pr_comment`, `git_pr_review`, `git_pr_comment_edit`, `git_issue_comment`, `git_issue_comment_edit`, `git_issue_create`, `git_discussion_create`, `git_discussion_comment`.

Write tools ask a person for approval on a card under the call (or in the Inbox) before they run: the call parks until the person answers yes or no.

## Setup

Uses the `git` and `gh` CLIs installed and authenticated on the machine Pi Roam's server runs on. Tools run in the session's working folder. A session working on another machine is refused (git-me runs where the server runs).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-git-me
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/git-me
```

## Development

```sh
npm run check
npm test
```
