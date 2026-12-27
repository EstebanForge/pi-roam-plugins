// The Asana tools, ported from @estebanforge/pi-asana-me: the tool definitions in lib/tools are the extension's own,
// adapted to Pi Roam's tool shape (direct tools the model calls by name).

import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { downloadAttachmentTool } from "./lib/tools/attachment-download.ts";
import { listAttachmentsTool } from "./lib/tools/attachment-list.ts";
import { addCommentTool } from "./lib/tools/comment-add.ts";
import { getCommentTool } from "./lib/tools/comment-get.ts";
import { getTaskCommentsTool } from "./lib/tools/comment-list.ts";
import { updateCommentTool } from "./lib/tools/comment-update.ts";
import { createTasksTool } from "./lib/tools/create-tasks.ts";
import { batchSetCustomFieldsTool } from "./lib/tools/custom-fields-batch.ts";
import { getCustomFieldsTool } from "./lib/tools/custom-fields-get.ts";
import { setCustomFieldsTool } from "./lib/tools/custom-fields-set.ts";
import { getMeTool } from "./lib/tools/me.ts";
import { getMyTasksTool } from "./lib/tools/my-tasks.ts";
import { getProjectTool, getProjectsTool } from "./lib/tools/project.ts";
import { searchObjectsTool } from "./lib/tools/search.ts";
import { statusOverviewTool } from "./lib/tools/status.ts";
import { getTaskDescriptionTool } from "./lib/tools/task-description.ts";
import { getTaskTool } from "./lib/tools/task.ts";
import { getTasksTool } from "./lib/tools/tasks.ts";
import { updateTasksTool } from "./lib/tools/update-tasks.ts";
import type { ToolDefinition } from "./lib/tool-types.ts";

const TOOLS: readonly ToolDefinition[] = [
	searchObjectsTool,
	getMeTool,
	getMyTasksTool,
	getTaskTool,
	getTaskDescriptionTool,
	getTasksTool,
	getProjectTool,
	getProjectsTool,
	statusOverviewTool,
	createTasksTool,
	updateTasksTool,
	getCustomFieldsTool,
	setCustomFieldsTool,
	batchSetCustomFieldsTool,
	addCommentTool,
	updateCommentTool,
	getCommentTool,
	getTaskCommentsTool,
	listAttachmentsTool,
	downloadAttachmentTool,
];

/** What the agent is told before the tools' descriptions. */
export const GUIDANCE = [
	"Asana tools act as you, over ASANA_ACCESS_TOKEN.",
	"Use asana_search_objects first when you do not know a GID; pass a workspace from asana_get_me as workspace.",
	"asana_get_my_tasks is the shortcut for your task list; asana_get_tasks reads by project, section, tag or assignee; asana_get_task gives one task (notes truncated at 2000 chars: call asana_get_task_description for the full body).",
	"Write tools (asana_create_tasks, asana_update_tasks, asana_add_comment, asana_update_comment, asana_set_custom_fields, asana_batch_set_custom_fields) ask a person for approval on a card under the call before they run: call them directly; Pi Roam parks the call until the person answers yes or no.",
	"Custom fields: asana_get_custom_fields reads the schema and current values; asana_set_custom_fields writes by field name. asana_add_comment defaults to plain text; html=true is only for @-mentions or inline formatting with the allowed tag set.",
].join(" ");

/** The Asana tools as Pi Roam tools: the model calls them directly. */
async function sessionCwd(harness: { readonly value: OpenHarness | undefined } | undefined, conversationId: unknown, context: never): Promise<string> {
	try {
		const open = harness?.value;
		if (open === undefined) return process.cwd();
		const location = await open.location(conversationKey(conversationId as never), context);
		const env = location === undefined ? undefined : await open.env(location, context);
		return env?.cwd ?? process.cwd();
	} catch {
		return process.cwd();
	}
}

export function asanaTools(harness?: { readonly value: OpenHarness | undefined }) {
	return TOOLS.map((def) =>
		defineTool({
			name: def.name,
			direct: true,
			description: def.description,
			parameters: def.parameters as Record<string, unknown>,
			execute: async (args, api, context) => {
				const cwd = await sessionCwd(harness, api.conversationId, context as never);
				const result = await def.execute("", args, context.abortSignal, undefined, { hasUI: true, ui: {}, cwd });
				return {
					output: result.content,
					...(result.details === undefined ? {} : { details: result.details as never }),
				};
			},
		}),
	);
}
