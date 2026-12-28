// The Atlassian tools, ported from @pi-stef/atlassian: its three registration functions fill a collector in place of
// pi's ExtensionAPI, and the collected tool definitions are adapted to Pi Roam's direct tools.

import { isAbsolute as isAbsolutePath, relative as relativePath, resolve as resolvePath } from "node:path";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { registerConfluenceTools } from "./lib/confluence/tools.ts";
import { registerJiraSoftwareTools } from "./lib/jira/softwareTools.ts";
import { registerJiraPlatformTools } from "./lib/jira/tools.ts";
import { successMessage } from "./lib/tools/register-helper.ts";
import { atlassianWebUrl } from "./lib/web-url.ts";
import type { ToolDefinition } from "./lib/tool-types.ts";
import { WRITE_TOOLS } from "./gate.ts";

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

/** The tool groups: each switch in the Atlassian tools thing turns one group on or off. */
export type ToolGroup = "jira" | "jiraSoftware" | "confluence";

/** Jira Software's tools (boards, sprints, backlog, epics, ranking): the jira_ tools of the software client. */
const JIRA_SOFTWARE_TOOLS = new Set([
	"jira_get_agile_boards",
	"jira_create_board",
	"jira_update_board",
	"jira_delete_board",
	"jira_get_board_issues",
	"jira_get_sprints_from_board",
	"jira_get_sprint_issues",
	"jira_link_to_epic",
	"jira_create_sprint",
	"jira_update_sprint",
	"jira_delete_sprint",
	"jira_move_issues_to_sprint",
	"jira_get_backlog_issues",
	"jira_rank_backlog_issues",
	"jira_get_epic_issues",
]);

/** The group a tool belongs to: Confluence's tools, Jira Software's, and everything else is Jira. */
export function groupOf(name: string): ToolGroup {
	if (name.startsWith("confluence_")) return "confluence";
	if (JIRA_SOFTWARE_TOOLS.has(name)) return "jiraSoftware";
	return "jira";
}

/** The tools the switches turn on, in their order. */
export function enabledTools(switches: { readonly jira: boolean; readonly jiraSoftware: boolean; readonly confluence: boolean }) {
	return TOOLS.filter((tool) => switches[groupOf(tool.name)]);
}

/** What the agent is told before the tools' descriptions. */
export const GUIDANCE = [
	"Atlassian tools act as you on Jira and Confluence, over ATLASSIAN_BASE_URL, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN.",
	"Use jira_search_issues or jira_list_projects to find issues; jira_issue and jira_get_issue read one issue (jira_issue renders it as Markdown, includeContext adds linked Jira and Confluence context).",
	"confluence_page and confluence_get_page read pages; confluence_search searches with CQL.",
	"Write tools (jira_create_issue, jira_update_issue, jira_delete_issue, jira_transition_issue, jira_add_comment, jira_add_worklog, links, versions, boards, sprints and Confluence page writes) ask a person for approval on a card under the call before they run: call them directly; Pi Roam parks the call until the person answers yes or no.",
	"Figma context is not part of this port: Figma links are listed as inaccessible.",
].join(" ");

/** One collected Atlassian tool as a Pi Roam direct tool. */
export function toTool(def: ToolDefinition) {
	return defineTool({
		name: def.name,
		direct: true,
		description: def.description,
		parameters: def.parameters as Record<string, unknown>,
		execute: async (args, api, context) => {
			if (def.name === "jira_download_attachments") {
				const outputDir = (args as { outputDir?: unknown }).outputDir;
				if (typeof outputDir === "string" && outputDir !== "") {
					const cwd = (api as { env?: { cwd?: string } }).env?.cwd ?? process.cwd();
					const target = resolvePath(cwd, outputDir);
					const relative = relativePath(resolvePath(cwd), target);
					if (relative.startsWith("..") || isAbsolutePath(relative)) {
						return {
							output: [
								{
									type: "text" as const,
									text: `atlassian-me: refused to download - outputDir "${outputDir}" is outside the session's working folder (${cwd}). Omit outputDir for the default folder, or pass a folder inside the working folder.`,
								},
							],
						};
					}
				}
			}
			const result = await def.execute("", args, context.abortSignal);
			const write = WRITE_TOOLS.includes(def.name);
			if (!write) {
				return {
					output: result.content,
					...(result.details === undefined ? {} : { details: result.details as never }),
				};
			}
			// A write's result carries the success line and the browser URL of what it made or changed, for the
			// transcript's result card and for the agent to cite.
			const url = atlassianWebUrl(def.name, args, result.details);
			const message = successMessage(def.name, args);
			const raw = result.details;
			const object = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
			const extra = { message, ...(url === undefined ? {} : { url }) };
			const details = object === undefined ? extra : { ...object, ...extra };
			const output = url === undefined ? result.content : [...result.content, { type: "text" as const, text: `\n  url: ${url}` }];
			return { output, details: details as never };
		},
	});
}

/** The Atlassian tools as Pi Roam tools: the model calls them directly. */
export function atlassianTools() {
	return TOOLS.map(toTool);
}
