import { atlassianPlugin } from "./plugin.ts";

export const messages = atlassianPlugin.messages({
	en: {
		toolsTitle: "Atlassian tools",
		toolsNote: "Turn a group off to keep its tools out of the agents' context here and below.",
		jira: "Jira",
		jiraLine: "Issues, search, comments, worklogs, links, versions, attachments, issue context and story context.",
		jiraSoftware: "Jira Software",
		jiraSoftwareLine: "Boards, sprints, backlog, epics and ranking.",
		confluence: "Confluence",
		confluenceLine: "Spaces, pages, comments, labels, search and page context.",
		tickRead: "Read",
		tickEdit: "Edit",
	},
});
