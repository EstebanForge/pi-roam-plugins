// The gate on the Asana write tools, on Pi Roam's native approval request: a write tool's call raises a request from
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

/** What a person is asked about `name` with `args`: its title and preview; `undefined`: not a gated write tool. */
export function questionFor(
	name: string,
	args: Record<string, unknown>,
): { tool: string; title: string; summary: string } | undefined {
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
	const summary = typeof args.text === "string" ? args.text : JSON.stringify(args, null, 2);
	return { tool: name, title, summary: summary.slice(0, 20_000) };
}

/** The gate on the Asana write tools. */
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

/** Whether a settlement says run it: resolved with a yes. */
export function approved({ status, result }: Pick<RequestSettledValue, "status" | "result">): boolean {
	return status === "resolved" && typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

/** What the agent is told when its call won't run. */
function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this Asana write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this Asana write.";
}
