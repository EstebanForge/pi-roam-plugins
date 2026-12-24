// The gate on the Slack write tools, on Pi Roam's native approval request: a write tool's call raises a request from
// the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or
// is refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. The message text the person edits in the card is written into the call's arguments on approval. The hook
// reruns on every wake, so the request id and the arguments asked about are memoized in the call's task.

import { resolve as resolvePath } from "node:path";
import type { JsonObject, RequestId } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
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
/** The most the approval card's summary can hold (ApprovalInput.summary max). */
export const MAX_SUMMARY_CHARS = 20_000;

/** What Slack renders for `args.blocks`, shown on the card: the JSON string as given. */
function blocksShown(blocks: unknown): string | undefined {
	if (blocks === undefined) return undefined;
	const json = typeof blocks === "string" ? blocks : JSON.stringify(blocks);
	return `blocks:\n${json}`;
}

export function questionFor(name: string, args: Record<string, unknown>, cwd: string = process.cwd()): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const text = typeof args.text === "string" ? args.text : "";
	if (name === "slack_post_message") {
		const channel = typeof args.channel === "string" ? args.channel : undefined;
		const toUser = typeof args.to_user === "string" ? args.to_user : undefined;
		const threadTs = typeof args.thread_ts === "string" ? args.thread_ts : undefined;
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string").map((p) => resolvePath(cwd, p)) : [];
		const blocks = blocksShown(args.blocks);
		const details = [
			`to: ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			threadTs ? `thread: ${threadTs}` : undefined,
			images.length > 0 ? `images: ${images.join(", ")}` : undefined,
			blocks,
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
		const blocks = blocksShown(args.blocks);
		return {
			tool: name,
			title: `Edit message ${ts} in ${channel}`,
			summary: [`channel: ${channel}`, `message: ${ts}`, blocks].filter((line): line is string => line !== undefined).join("\n"),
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

async function gateCwd(harness: { readonly value: OpenHarness | undefined } | undefined, conversationId: string, context: never): Promise<string> {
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

/** The gate on the Slack write tools. */
export function approvalGate(harness?: { readonly value: OpenHarness | undefined }) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const cwd = await gateCwd(harness, api.conversationId, context as never);
			const question = questionFor(call.name, call.arguments, cwd);
			if (question === undefined) return undefined;
			// The card must show everything that will be posted: refuse a call whose text and blocks do not fit.
			if (question.summary.length > MAX_SUMMARY_CHARS) {
				return { block: `slack-me: the message and its blocks are ${question.summary.length} characters, over the ${MAX_SUMMARY_CHARS}-character approval card limit. Shorten the message or split it.` };
			}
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
