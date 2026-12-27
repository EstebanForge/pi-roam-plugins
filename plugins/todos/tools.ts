// The todo tool: session-owned task lists with create, update, list, get, delete, clear and atomic batch actions.
// State lives in the conversation's TodoDoc; the prompt section in worker.ts shows its open tasks to the model.

import { arr, bool, num, obj, oneOf, opt, str, unknown, described } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { TodoDoc, emptyState, type TodoState } from "./contract.ts";
import { applyTodo, changesState, formatContent, type TodoOp, type TodoParams } from "./lib/tasks.ts";

const BatchOpSchema = obj({
	action: oneOf("create", "update", "delete"),
	ref: opt(described(str(), "Unique call-scoped name (create only); later ops may use it as an id or dependency.")),
	id: opt(described(unknown(), "Task id, or a ref of an earlier create in this call (update, delete).")),
	subject: opt(str()),
	group: opt(str()),
	description: opt(str()),
	activeForm: opt(str()),
	status: opt(oneOf("pending", "in_progress", "completed", "deleted")),
	blockedBy: opt(arr(described(unknown(), "Task id or ref of an earlier create."))),
	addBlockedBy: opt(arr(described(unknown(), "Task id or ref of an earlier create."))),
	removeBlockedBy: opt(arr(described(unknown(), "Task id or ref of an earlier create."))),
	owner: opt(str()),
	metadata: opt(described(unknown(), "Arbitrary metadata; null deletes a key on update.")),
});

export function todoTools() {
	return [
		defineTool({
			name: "todo",
			direct: true,
			description:
				"Use for 3+ steps, user task lists, delegated units or SDD phases; capture requirements immediately after new instructions. Create items up front; mark in_progress BEFORE starting, complete immediately when done. Parallel in_progress allowed. Skip trivial single tasks and conversation. Actions: create, update, list, get, delete, clear (reset all), batch. Lifecycle: pending → in_progress → completed; deleted is a tombstone.",
			parameters: obj({
				action: described(oneOf("create", "update", "list", "get", "delete", "clear", "batch"), "Required in every call: the operation; batch applies ops[] atomically in order."),
				subject: opt(described(str(), "Task subject line (required for create).")),
				group: opt(described(str(), "Group label.")),
				description: opt(described(str(), "Long-form task description.")),
				activeForm: opt(described(str(), "Present-continuous spinner label shown while status is in_progress (e.g. 'writing tests').")),
				status: opt(described(oneOf("pending", "in_progress", "completed", "deleted"), "Create status: pending (default), in_progress or completed; create rejects deleted. Multiple tasks may be in_progress. On list, filters by status.")),
				blockedBy: opt(described(arr(num()), "Initial blockedBy ids (create only).")),
				addBlockedBy: opt(described(arr(num()), "Task ids to add to blockedBy (update only, additive merge).")),
				removeBlockedBy: opt(described(arr(num()), "Task ids to remove from blockedBy (update only, additive merge).")),
				owner: opt(described(str(), "Agent/owner assigned to this task.")),
				metadata: opt(described(unknown(), "Arbitrary metadata; pass null value for a key to delete that key on update.")),
				id: opt(described(num(), "Task id (required for update, get, delete).")),
				includeDeleted: opt(described(bool(), "If true, list action returns deleted (tombstoned) tasks as well. Default: false.")),
				ops: opt(described(arr(BatchOpSchema), "Batch: 1-50 ordered create/update/delete ops, all-or-nothing. Op fields match top-level fields. ref: unique call-scoped name (create only). id/dependencies: numbers are task ids; strings are refs from earlier creates in this call, not persisted ids.")),
			}),
			execute: async (args, api, context) => {
				const params = args as unknown as TodoParams;
				// Read, apply and write in one commit: parallel calls in a round serialize on the document, so no update
				// is lost and ids stay unique.
				let op: TodoOp | undefined;
				let state: TodoState = emptyState();
				await api.commit(async (tx) => {
					const doc = await tx.doc(TodoDoc, api.conversationId);
					const current: TodoState = {
						tasks: Array.isArray(doc.tasks) ? doc.tasks : [],
						nextId: typeof doc.nextId === "number" && doc.nextId >= 1 ? doc.nextId : 1,
					};
					const result = applyTodo(current, params, api.now());
					op = result.op;
					state = result.state;
					if (result.op.kind !== "error" && changesState(result.op)) {
						doc.tasks = result.state.tasks;
						doc.nextId = result.state.nextId;
					}
				}, context);
				const applied: TodoOp = op ?? { kind: "error", message: "todo was not applied" };
				const text = formatContent(applied, state);
				const details = {
					action: params.action,
					tasks: state.tasks,
					nextId: state.nextId,
					...(applied.kind === "error" ? { error: applied.message } : {}),
					...(applied.kind === "batch" ? { results: applied.results } : {}),
				};
				return { output: [{ type: "text" as const, text }], details: details as never };
			},
		}),
	];
}
