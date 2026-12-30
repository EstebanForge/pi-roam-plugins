// The Asana tools, ported from @estebanforge/pi-asana-me: the tool definitions in lib/tools are the extension's own,
// adapted to Pi Roam's tool shape through the shared session core (direct tools the model calls by name).

import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { roamTools, sessionFolder, type ToolDefinition } from "@estebanforge/pi-roam-session-core";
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

/** The tools that read or write local files (image paths, attachment downloads); API-only tools need no session folder. */
const LOCAL_PATH_TOOLS = new Set(["asana_add_comment", "asana_attachment_download"]);

/** The Asana tools as Pi Roam tools: the model calls them directly. */
export function asanaTools(harness?: { readonly value: OpenHarness | undefined }) {
	return roamTools(TOOLS, {
		prepare: async (def, _args, api, context) => {
			const folder = await sessionFolder(harness, api.conversationId, context);
			// A path tool on a session working on another machine (or one whose folder cannot be resolved) cannot resolve
			// its local paths here; refuse instead of using the server folder. API-only tools still work.
			if (!folder.ok && LOCAL_PATH_TOOLS.has(def.name) && folder.kind !== "no-harness") {
				return {
					error: folder.remote
						? `asana-me: ${folder.reason}; the Asana tools run on the machine Pi Roam's server runs on.`
						: `asana-me: ${folder.reason}; local file paths need the session's working folder.`,
				};
			}
			return { ctx: { cwd: folder.ok ? folder.cwd : process.cwd(), hasUI: true, ui: {} } };
		},
	});
}
