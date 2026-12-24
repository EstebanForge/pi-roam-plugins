// The gate on the Atlassian write tools, on Pi Roam's native approval request: a write tool's call raises a request
// from the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs
// or is refused. A call whose arguments changed since it was asked about is refused. The hook reruns on every wake, so
// the request id and the arguments asked about are memoized in the call's task.

import type { RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { AtlassianApproval } from "./contract.ts";
import { atlassianPlugin } from "./plugin.ts";

type Asked = { readonly request: RequestId; readonly args: string };

const ASKED = atlassianPlugin.id("asked");

/** The Atlassian write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = [
	"jira_create_issue",
	"jira_update_issue",
	"jira_delete_issue",
	"jira_transition_issue",
	"jira_add_comment",
	"jira_add_worklog",
	"jira_create_issue_link",
	"jira_remove_issue_link",
	"jira_create_version",
	"jira_batch_create_issues",
	"jira_batch_create_versions",
	"jira_create_board",
	"jira_update_board",
	"jira_delete_board",
	"jira_create_sprint",
	"jira_update_sprint",
	"jira_delete_sprint",
	"jira_move_issues_to_sprint",
	"jira_rank_backlog_issues",
	"jira_link_to_epic",
	"confluence_create_page",
	"confluence_update_page",
	"confluence_delete_page",
	"confluence_add_label",
	"confluence_add_comment",
];

/** What a person is asked about `name` with `args`: its title and preview; `undefined`: not a gated write tool. */
export function questionFor(
	name: string,
	args: Record<string, unknown>,
): { tool: string; title: string; summary: string } | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const summary = JSON.stringify(args, null, 2) ?? "{}";
	return { tool: name, title: name.replaceAll("_", " "), summary };
}

/** The most the approval card's summary can hold (ApprovalInput.summary max). */
export const MAX_SUMMARY_CHARS = 20_000;

/** The gate on the Atlassian write tools. */
export function approvalGate() {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const question = questionFor(call.name, call.arguments);
			if (question === undefined) return undefined;
			// The card must show the whole call: an oversized one (a long Confluence body) is refused instead of cut.
			if (question.summary.length > MAX_SUMMARY_CHARS) {
				return { block: `atlassian-me: the call is ${question.summary.length} characters, over the ${MAX_SUMMARY_CHARS}-character approval card limit. Shorten the content or split it.` };
			}
			const asked = await api.memo<Asked>(ASKED, context);
			const args = JSON.stringify(call.arguments);
			if (asked !== undefined && asked.args !== args)
				return { block: "The request changed after a person was asked about it." };
			const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") return approved(settled.value) ? undefined : { block: refusal(settled.value) };
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
			try {
				receipt = await raiseAsAgents(
					AtlassianApproval,
					{ input: question, why: "The agent wants to write to Jira or Confluence as you." },
					withRequestInvocation(gated, context),
				);
			} catch (error) {
				if (asked === undefined) throw error;
				return { sleep: { signals: [RequestSettled.key(asked.request)] } };
			}
			if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, args }, context);
			if (receipt.status !== "open" && receipt.status !== "resolved")
				return { block: refusal({ status: receipt.status }) };
			return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
		},
	});
}

/** Whether a settlement says run it: resolved with a yes. */
export function approved({ status, result }: Pick<RequestSettledValue, "status" | "result">): boolean {
	return status === "resolved" && typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this Atlassian write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this Atlassian write.";
}
