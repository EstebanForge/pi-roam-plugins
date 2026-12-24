# Atlassian

Jira, Jira Software and Confluence tools that act as you, ported from `@pi-stef/atlassian` to Pi Roam.

## Tools

54 tools: Jira issues, search, comments, worklogs, transitions, links, versions, attachments and changelogs; Jira Software boards, sprints, backlog and epics; Confluence spaces, pages, comments, labels and search. Plus `jira_issue`, `jira_get_issue` and `story_context` for Markdown issue context (Jira and Confluence links; Figma links are listed as inaccessible).

Write tools ask a person for approval on a card under the call (or in the Inbox) before they run: the call parks until the person answers yes or no.

## Setup

Set `ATLASSIAN_BASE_URL` (or `ATLASSIAN_DOMAIN`), `ATLASSIAN_EMAIL` and `ATLASSIAN_API_TOKEN` in the environment of the machine Pi Roam's server runs on.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-atlassian
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/atlassian
```

## Development

```sh
npm run check
npm test
```
