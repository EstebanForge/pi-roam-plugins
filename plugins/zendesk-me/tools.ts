// The Zendesk tools, ported from @estebanforge/pi-zendesk-me: the tool definitions in lib/tools are the extension's
// own, adapted to Pi Roam's tool shape (direct tools the model calls by name).

import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { downloadAttachmentTool } from "./lib/tools/download-attachment.ts";
import { getCommentsTool } from "./lib/tools/get-comments.ts";
import { getOrganizationTool } from "./lib/tools/get-organization.ts";
import { getTicketTool } from "./lib/tools/get-ticket.ts";
import { getUserTool } from "./lib/tools/get-user.ts";
import { getViewTool } from "./lib/tools/get-view.ts";
import { searchTool } from "./lib/tools/search.ts";
import type { ToolDefinition } from "./lib/tool-types.ts";

const TOOLS: readonly ToolDefinition[] = [
	getTicketTool,
	getCommentsTool,
	searchTool,
	getUserTool,
	getOrganizationTool,
	downloadAttachmentTool,
	getViewTool,
];

/** What the agent is told before the tools' descriptions. */
export const GUIDANCE = [
	"Zendesk tools are read-only and act on the tenant configured via ZENDESK_SUBDOMAIN.",
	"zendesk_get_ticket and zendesk_get_comments accept a raw ticket id or a pasted agent URL like https://<subdomain>.zendesk.com/agent/tickets/7942.",
	"Ticket descriptions and comment bodies come back as stripped plain text; never paste raw HTML at the person.",
	"Attachments: zendesk_get_comments lists them as 'attachment: #ID name'; call zendesk_download_attachment with that #ID, then read the returned path.",
	"Saved views (filter URLs like .../agent/filters/<id>) are readable with zendesk_get_view.",
	"Authentication uses Zendesk OAuth client credentials; tokens are fetched and cached internally. Never ask for an API token.",
].join(" ");

/** The Zendesk tools as Pi Roam tools: the model calls them directly. */
export function zendeskTools() {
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
