// The Slack tools, ported from @estebanforge/pi-slack-me: the tool definitions in lib/tools are the extension's own,
// adapted to Pi Roam's tool shape through the shared session core (direct tools the model calls by name, like the pi
// extension's).

import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { roamTools, sessionFolder, type ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { deleteMessageTool } from "./lib/tools/delete-message.ts";
import { downloadFileTool } from "./lib/tools/download-file.ts";
import { listChannelsTool } from "./lib/tools/list-channels.ts";
import { postMessageTool } from "./lib/tools/post-message.ts";
import { readMessagesTool } from "./lib/tools/read-messages.ts";
import { readThreadTool } from "./lib/tools/read-thread.ts";
import { searchTool } from "./lib/tools/search.ts";
import { updateMessageTool } from "./lib/tools/update-message.ts";

const TOOLS: readonly ToolDefinition[] = [
	listChannelsTool,
	readMessagesTool,
	readThreadTool,
	searchTool,
	downloadFileTool,
	postMessageTool,
	updateMessageTool,
	deleteMessageTool,
];

/** What the agent is told before the tools' descriptions: the act-as-me model and the write gate at the chat. */
export const GUIDANCE = [
	"Slack tools act as the USER, not a bot: they read and post exactly what the user's Slack account can, including DMs and private channels the user is a member of.",
	"Use slack_list_channels first to discover conversation IDs (channels C..., DMs D..., groups).",
	"Write tools (slack_post_message, slack_update_message, slack_delete_message) ask a person for approval on a card under the call before they run: call them directly; Pi Roam parks the call until the person answers yes or no.",
	"When a message references a file, use slack_download_file with the file ID, then read the returned path.",
].join(" ");

/** The tool that reads local image paths; API-only tools need no session folder. */
const LOCAL_PATH_TOOLS = new Set(["slack_post_message"]);

/** The Slack tools as Pi Roam tools: the model calls them directly, as it does in the pi extension. */
export function slackTools(harness?: { readonly value: OpenHarness | undefined }) {
	return roamTools(TOOLS, {
		prepare: async (def, _args, api, context) => {
			const folder = await sessionFolder(harness, api.conversationId, context);
			// A path tool on a session working on another machine (or one whose folder cannot be resolved) cannot resolve
			// its local paths here; refuse instead of using the server folder. API-only tools still work.
			if (!folder.ok && LOCAL_PATH_TOOLS.has(def.name) && folder.kind !== "no-harness") {
				return {
					error: folder.remote
						? `slack-me: ${folder.reason}; the Slack tools run on the machine Pi Roam's server runs on.`
						: `slack-me: ${folder.reason}; local file paths need the session's working folder.`,
				};
			}
			return { ctx: { cwd: folder.ok ? folder.cwd : process.cwd() } };
		},
	});
}
