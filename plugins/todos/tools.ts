// The todo tool: session-owned task lists with create, update, list, get, delete, clear and atomic batch actions.
// State lives in the conversation's TodoDoc; the prompt section in worker.ts shows its open tasks to the model.

import { arr, bool, num, obj, oneOf, opt, str, unknown } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { TodoDoc, emptyState, type TodoState } from "./contract.ts";
import { applyTodo, changesState, formatContent, type TodoParams } from "./lib/tasks.ts";

const BatchOpSchema = obj({
	action: oneOf("create", "update", "delete"),
	ref: opt(str({ description: "Unique call-scoped name (create only); later ops may use it as an id or dependency." })),
	id: opt(unknown({ description: "Task id, or a ref of an earlier create in this call (update, delete)." })),
	subject: opt(str()),
	group: opt(str()),
	description: opt(str()),
	activeForm: opt(str()),
	status: opt(oneOf("pending", "in_progress", "completed", "deleted")),
	blockedBy: opt(arr(unknown({ description: "Task id or ref of an earlier create." }))),
	addBlockedBy: opt(arr(unknown({ description: "Task id or ref of an earlier create." }))),
	removeBlockedBy: opt(arr(unknown({ description: "Task id or ref of an earlier create." }))),
	owner: opt(str()),
	metadata: opt(unknown({ description: "Arbitrary metadata; null deletes a key on update." })),
});

export function todoTools() {
	return [
		defineTool({
			name: "todo",
			direct: true,
			description:
				"Use for 3+ steps, user task lists, delegated units or SDD phases; capture requirements immediately after new instructions. Create items up front; mark in_progress BEFORE starting, complete immediately when done. Parallel in_progress allowed. Skip trivial single tasks and conversation. Actions: create, update, list, get, delete, clear (reset all), batch. Lifecycle: pending → in_progress → completed; deleted is a tombstone.",
			parameters: obj({
				action: oneOf("create", "update", "list", "get", "delete", "clear", "batch", {
					description: "Required in every call: the operation; batch applies ops[] atomically in order.",
				}),
				subject: opt(str({ description: "Task subject line (required for create)." })),
				group: opt(str({ description: "Group label." })),
				description: opt(str({ description: "Long-form task description." })),
				activeForm: opt(str({ description: "Present-continuous spinner label shown while status is in_progress (e.g. 'writing tests')." })),
				status: opt(oneOf("pending", "in_progress", "completed", "deleted", {
					description: "Create status: pending (default), in_progress or completed; create rejects deleted. Multiple tasks may be in_progress. On list, filters by status.",
				})),
				blockedBy: opt(arr(num(), { description: "Initial blockedBy ids (create only)." })),
				addBlockedBy: opt(arr(num(), { description: "Task ids to add to blockedBy (update only, additive merge)." })),
				removeBlockedBy: opt(arr(num(), { description: "Task ids to remove from blockedBy (update only, additive merge)." })),
				owner: opt(str({ description: "Agent/owner assigned to this task." })),
				metadata: opt(unknown({ description: "Arbitrary metadata; pass null value for a key to delete that key on update." })),
				id: opt(num({ description: "Task id (required for update, get, delete)." })),
				includeDeleted: opt(bool({ description: "If true, list action returns deleted (tombstoned) tasks as well. Default: false." })),
				ops: opt(arr(BatchOpSchema, {
					description: "Batch: 1-50 ordered create/update/delete ops, all-or-nothing. Op fields match top-level fields. ref: unique call-scoped name (create only). id/dependencies: numbers are task ids; strings are refs from earlier creates in this call, not persisted ids.",
				})),
			}),
			execute: async (args, api, context) => {
				const params = args as unknown as TodoParams;
				const state = (await api.snapshot(TodoDoc, api.conversationId, context)) ?? emptyState();
				const result = applyTodo(state, params, api.now());
				if (result.op.kind !== "error" && changesState(result.op)) {
					const next: TodoState = result.state;
					await api.commit(async (tx) => {
						const draft = await tx.doc(TodoDoc, api.conversationId);
						draft.tasks = next.tasks;
						draft.nextId = next.nextId;
					}, context);
				}
				const text = formatContent(result.op, result.state);
				const details = {
					action: params.action,
					tasks: result.state.tasks,
					nextId: result.state.nextId,
					...(result.op.kind === "error" ? { error: result.op.message } : {}),
					...(result.op.kind === "batch" ? { results: result.op.results } : {}),
				};
				return { output: [{ type: "text" as const, text }], details: details as never };
			},
		}),
	];
}
