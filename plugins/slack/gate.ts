// The gate on the Slack write tools, on Pi Roam's native approval request: a write tool's call raises a request from
// the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or
// is refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. The hook reruns on every wake, so the request id and the arguments asked about are memoized in the call's task.

import type { RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { SlackApproval } from "./contract.ts";
import { summarizeDeleteMessage, summarizePostMessage, summarizeUpdateMessage } from "./lib/confirm.ts";
import { slackPlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string };

/** The memo of a call's task holding its `Asked`. */
const ASKED = slackPlugin.id("asked");

/** The Slack write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = ["slack_post_message", "slack_update_message", "slack_delete_message"];

/** What a person is asked about `name` with `args`: its title and preview; `undefined`: not a gated write tool. */
export function questionFor(
	name: string,
	args: Record<string, unknown>,
): { tool: string; title: string; summary: string } | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const text = typeof args.text === "string" ? args.text : "";
	if (name === "slack_post_message") {
		const channel = typeof args.channel === "string" ? args.channel : undefined;
		const toUser = typeof args.to_user === "string" ? args.to_user : undefined;
		const threadTs = typeof args.thread_ts === "string" ? args.thread_ts : undefined;
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string") : [];
		return {
			tool: name,
			title: `Send message to ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			summary: summarizePostMessage({ channel, toUser, threadTs, text, images }),
		};
	}
	if (name === "slack_update_message") {
		const channel = typeof args.channel === "string" ? args.channel : "";
		const ts = typeof args.ts === "string" ? args.ts : "";
		return { tool: name, title: `Edit message ${ts} in ${channel}`, summary: summarizeUpdateMessage({ channel, ts, text }) };
	}
	const channel = typeof args.channel === "string" ? args.channel : "";
	const ts = typeof args.ts === "string" ? args.ts : "";
	return { tool: name, title: `Delete message ${ts} in ${channel}`, summary: summarizeDeleteMessage({ channel, ts }) };
}

/** The gate on the Slack write tools. */
export function approvalGate() {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const question = questionFor(call.name, call.arguments);
			if (question === undefined) return undefined;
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
					SlackApproval,
					{ input: question, why: "The agent wants to write to Slack as you." },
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

/** What the agent is told when its call won't run. */
function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this Slack write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this Slack write.";
}
