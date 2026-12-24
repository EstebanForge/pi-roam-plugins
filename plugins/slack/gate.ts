// The gate on the Slack write tools, on Pi Roam's native approval request: a write tool's call raises a request from
// the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or
// is refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. The message text the person edits in the card is written into the call's arguments on approval. The hook
// reruns on every wake, so the request id and the arguments asked about are memoized in the call's task.

import type { JsonObject, RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { SlackApproval } from "./contract.ts";
import { summarizeDeleteMessage } from "./lib/confirm.ts";
import { slackPlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string };

/** The memo of a call's task holding its `Asked`. */
const ASKED = slackPlugin.id("asked");

/** The Slack write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = ["slack_post_message", "slack_update_message", "slack_delete_message"];

/** What a person is asked about `name` with `args`: its title, the details and the editable text. */
export type ApprovalQuestion = {
	readonly tool: string;
	readonly title: string;
	readonly summary: string;
	readonly draft?: string;
	readonly draftLabel?: string;
	readonly field?: "text";
};

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export function questionFor(name: string, args: Record<string, unknown>): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const text = typeof args.text === "string" ? args.text : "";
	if (name === "slack_post_message") {
		const channel = typeof args.channel === "string" ? args.channel : undefined;
		const toUser = typeof args.to_user === "string" ? args.to_user : undefined;
		const threadTs = typeof args.thread_ts === "string" ? args.thread_ts : undefined;
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string") : [];
		const details = [
			`to: ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			threadTs ? `thread: ${threadTs}` : undefined,
			images.length > 0 ? `images: ${images.map((p) => p.split("/").pop()).join(", ")}` : undefined,
			args.blocks !== undefined ? "with Block Kit blocks" : undefined,
		].filter((line): line is string => line !== undefined);
		return {
			tool: name,
			title: `Send message to ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			summary: details.join("\n"),
			draft: text,
			draftLabel: "Message",
			field: "text",
		};
	}
	if (name === "slack_update_message") {
		const channel = typeof args.channel === "string" ? args.channel : "";
		const ts = typeof args.ts === "string" ? args.ts : "";
		return {
			tool: name,
			title: `Edit message ${ts} in ${channel}`,
			summary: `channel: ${channel}\nmessage: ${ts}${args.blocks !== undefined ? "\nwith Block Kit blocks" : ""}`,
			draft: text,
			draftLabel: "Message",
			field: "text",
		};
	}
	const channel = typeof args.channel === "string" ? args.channel : "";
	const ts = typeof args.ts === "string" ? args.ts : "";
	return { tool: name, title: `Delete message ${ts} in ${channel}`, summary: summarizeDeleteMessage({ channel, ts }) };
}

/** `args` with the person's edited message text written into `text`. */
export function applyEdit(args: Record<string, unknown>, text: string): Record<string, unknown> {
	return { ...args, text };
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
			if (settled?.kind === "value") {
				const decision = decisionOf(settled.value);
				if (!decision.allow) return { block: refusal(settled.value) };
				if (question.draft !== undefined && decision.text !== undefined && decision.text !== question.draft) {
					return { arguments: applyEdit(call.arguments, decision.text) as JsonObject };
				}
				return undefined;
			}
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

/** The person's decision: allow, and the edited text when they changed it. */
export function decisionOf({ status, result }: Pick<RequestSettledValue, "status" | "result">): {
	readonly allow: boolean;
	readonly text?: string;
} {
	if (status !== "resolved" || typeof result !== "object" || result === null) return { allow: false };
	const record = result as { allow?: unknown; text?: unknown };
	return {
		allow: record.allow === true,
		...(typeof record.text === "string" ? { text: record.text } : {}),
	};
}

/** Whether a settlement says run it: resolved with a yes. */
export function approved(settlement: Pick<RequestSettledValue, "status" | "result">): boolean {
	return decisionOf(settlement).allow;
}

/** What the agent is told when its call won't run. */
function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this Slack write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this Slack write.";
}
