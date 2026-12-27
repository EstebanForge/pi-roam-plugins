// The Slack tools, ported from @estebanforge/pi-slack-me: the tool definitions in lib/tools are the extension's own,
// adapted to Pi Roam's tool shape (direct tools the model calls by name, like the pi extension's).

import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { deleteMessageTool } from "./lib/tools/delete-message.ts";
import { downloadFileTool } from "./lib/tools/download-file.ts";
import { listChannelsTool } from "./lib/tools/list-channels.ts";
import { postMessageTool } from "./lib/tools/post-message.ts";
import { readMessagesTool } from "./lib/tools/read-messages.ts";
import { readThreadTool } from "./lib/tools/read-thread.ts";
import { searchTool } from "./lib/tools/search.ts";
import { updateMessageTool } from "./lib/tools/update-message.ts";
import type { ToolDefinition } from "./lib/tool-types.ts";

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

/** The Slack tools as Pi Roam tools: the model calls them directly, as it does in the pi extension. */
/** The session's working folder, so relative image paths resolve against it, not the server's folder. */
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

export function slackTools(harness?: { readonly value: OpenHarness | undefined }) {
	return TOOLS.map((def) =>
		defineTool({
			name: def.name,
			direct: true,
			description: def.description,
			parameters: def.parameters as Record<string, unknown>,
			execute: async (args, api, context) => {
				const cwd = await sessionCwd(harness, api.conversationId, context as never);
				const result = await def.execute("", args, context.abortSignal, undefined, { cwd });
				return {
					output: result.content,
					...(result.details === undefined ? {} : { details: result.details as never }),
				};
			},
		}),
	);
}
