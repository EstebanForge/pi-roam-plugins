// The Atlassian tools, ported from @pi-stef/atlassian: its three registration functions fill a collector in place of
// pi's ExtensionAPI, and the collected tool definitions are adapted to Pi Roam's direct tools.

import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { registerConfluenceTools } from "./lib/confluence/tools.ts";
import { registerJiraSoftwareTools } from "./lib/jira/softwareTools.ts";
import { registerJiraPlatformTools } from "./lib/jira/tools.ts";
import type { ToolDefinition } from "./lib/tool-types.ts";

/** What the pi ExtensionAPI the registration functions need: only registerTool collects. */
function collect(): readonly ToolDefinition[] {
	const tools: ToolDefinition[] = [];
	const pi = {
		registerTool(tool: unknown) {
			tools.push(tool as ToolDefinition);
		},
		registerCommand() {},
	};
	registerConfluenceTools(pi as never);
	registerJiraPlatformTools(pi as never);
	registerJiraSoftwareTools(pi as never);
	return tools;
}

const TOOLS = collect();

/** What the agent is told before the tools' descriptions. */
export const GUIDANCE = [
	"Atlassian tools act as you on Jira and Confluence, over ATLASSIAN_BASE_URL, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN.",
	"Use jira_search_issues or jira_list_projects to find issues; jira_issue and jira_get_issue read one issue (jira_issue renders it as Markdown, includeContext adds linked Jira and Confluence context).",
	"confluence_page and confluence_get_page read pages; confluence_search searches with CQL.",
	"Write tools (jira_create_issue, jira_update_issue, jira_delete_issue, jira_transition_issue, jira_add_comment, jira_add_worklog, links, versions, boards, sprints and Confluence page writes) ask a person for approval on a card under the call before they run: call them directly; Pi Roam parks the call until the person answers yes or no.",
	"Figma context is not part of this port: Figma links are listed as inaccessible.",
].join(" ");

/** The Atlassian tools as Pi Roam tools: the model calls them directly. */
export function atlassianTools() {
	return TOOLS.map((def) =>
		defineTool({
			name: def.name,
			direct: true,
			description: def.description,
			parameters: def.parameters as Record<string, unknown>,
			execute: async (args, _api, context) => {
				const result = await def.execute("", args, context.abortSignal);
				return {
					output: result.content,
					...(result.details === undefined ? {} : { details: result.details as never }),
				};
			},
		}),
	);
}
