// The gate on memory_delete, on Pi Roam's native request: a delete call raises an approval request from the call and
// parks until a person answers; a declined or expired request blocks the call. The hook reruns on every wake, so the
// request id and the arguments asked about are memoized in the call's task.

import type { RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { MemoryDeleteApproval } from "./contract.ts";
import { agentMemoryPlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string };

const ASKED = agentMemoryPlugin.id("asked");

function refusal(status: string, why?: unknown): string {
	if (status === "expired") return "Nobody approved this memory deletion in time.";
	if (status === "closed") return "The memory deletion request was closed.";
	if (typeof why === "string" && why.trim() !== "") return `A person declined this memory deletion: ${why.trim()}`;
	return "A person declined this memory deletion.";
}

/** The gate on memory_delete: one beforeTool hook, as the harness iterates extensions' hooks. */
export function deleteGate() {
	return [
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (call.name !== "memory_delete") return undefined;
				const args = (call.arguments ?? {}) as Record<string, unknown>;
				const kind = typeof args.kind === "string" ? args.kind : "";
				const id = typeof args.id === "string" ? args.id : "";
				// Only kind=observations deletes observations; for a session the card must not list ids the delete ignores.
				const observationIds = kind === "observations" && Array.isArray(args.observationIds) ? args.observationIds.map((v) => String(v)).join(", ") : undefined;
				const reason = typeof args.reason === "string" ? args.reason : undefined;
				const asked = await api.memo<Asked>(ASKED, context);
				const serialized = JSON.stringify(call.arguments);
				if (asked !== undefined && asked.args !== serialized) return { block: "The deletion request changed after a person was asked about it." };
				const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
				if (settled?.kind === "value") {
					if (settled.value.status !== "resolved") return { block: refusal(settled.value.status) };
					const result = (settled.value.result ?? {}) as { allow?: unknown; why?: unknown };
					if (result.allow !== true) return { block: refusal("declined", result.why) };
					return undefined;
				}
				const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
				let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
				try {
					receipt = await raiseAsAgents(
						MemoryDeleteApproval,
						{
							input: { kind, id, ...(observationIds === undefined ? {} : { observationIds }), ...(reason === undefined ? {} : { reason }) },
							why: "The agent wants to delete from agentmemory; this is destructive.",
						},
						withRequestInvocation(gated, context),
					);
				} catch (error) {
					if (asked === undefined) throw error;
					return { sleep: { signals: [RequestSettled.key(asked.request)] } };
				}
				if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, args: serialized }, context);
				if (receipt.status !== "open" && receipt.status !== "resolved") return { block: refusal(receipt.status) };
				return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
			},
		}),
	];
}
