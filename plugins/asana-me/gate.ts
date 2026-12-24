// The gate on the Asana write tools, on Pi Roam's native approval request: a write tool's call raises a request from
// the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or
// is refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. A comment's text, edited in the card, is written into the call's arguments on approval. The hook reruns on
// every wake, so the request id and the arguments asked about are memoized in the call's task.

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
import { AsanaApproval } from "./contract.ts";
import { asanaPlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string };

/** The memo of a call's task holding its `Asked`. */
const ASKED = asanaPlugin.id("asked");

/** The Asana write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = [
	"asana_create_tasks",
	"asana_update_tasks",
	"asana_add_comment",
	"asana_update_comment",
	"asana_set_custom_fields",
	"asana_batch_set_custom_fields",
];

/** What a person is asked about `name` with `args`: its title, the details and the editable comment text. */
export type ApprovalQuestion = {
	readonly tool: string;
	readonly title: string;
	readonly summary: string;
	readonly draft?: string;
	readonly draftLabel?: string;
	readonly field?: "text";
};

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export const MAX_SUMMARY_CHARS = 20_000;

export function questionFor(name: string, args: Record<string, unknown>, cwd: string = process.cwd()): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const tasks = Array.isArray(args.tasks) ? args.tasks : [];
	const title = (() => {
		switch (name) {
			case "asana_create_tasks":
				return `Create ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
			case "asana_update_tasks":
				return `Update ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
			case "asana_add_comment":
				return `Comment on task ${String(args.task_gid ?? "")}`;
			case "asana_update_comment":
				return `Edit comment ${String(args.story_gid ?? "")}`;
			case "asana_set_custom_fields":
				return `Set custom fields on task ${String(args.task_gid ?? "")}`;
			default:
				return `Set custom fields on ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
		}
	})();
	if (name === "asana_add_comment" || name === "asana_update_comment") {
		const text = typeof args.text === "string" ? args.text : "";
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string").map((p) => resolvePath(cwd, p)) : [];
		const details = [
			name === "asana_add_comment" ? `task: ${String(args.task_gid ?? "")}` : `comment: ${String(args.story_gid ?? "")}`,
			args.html === true ? "HTML formatting" : undefined,
			images.length > 0 ? `images: ${images.join(", ")}` : undefined,
		].filter((line): line is string => line !== undefined);
		return {
			tool: name,
			title,
			summary: details.join("\n"),
			draft: text,
			draftLabel: "Comment",
			field: "text",
		};
	}
	const summary = JSON.stringify(args, null, 2);
	return { tool: name, title, summary };
}

/** `args` with the person's edited comment text written into `text`. */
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

/** The gate on the Asana write tools. */
export function approvalGate(harness?: { readonly value: OpenHarness | undefined }) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const cwd = await gateCwd(harness, api.conversationId, context as never);
			const question = questionFor(call.name, call.arguments, cwd);
			if (question === undefined) return undefined;
			// The card must show the whole call: an oversized one is refused instead of cut.
			if (question.summary.length > MAX_SUMMARY_CHARS) {
				return { block: `asana-me: the call is ${question.summary.length} characters, over the ${MAX_SUMMARY_CHARS}-character approval card limit. Split it into smaller calls.` };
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
					AsanaApproval,
					{ input: question, why: "The agent wants to write to Asana as you." },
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
	if (status === "expired") return "Nobody approved this Asana write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this Asana write.";
}
