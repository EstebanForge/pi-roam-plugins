import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { TodoDoc, emptyState } from "../contract.ts";
import { applyTodo, changesState, formatContent, isTransitionValid, renderOpenTasks } from "../lib/tasks.ts";
import { todosPlugin } from "../plugin.ts";
import { todoTools } from "../tools.ts";

describe("todos", () => {
	it("creates, updates, transitions and deletes tasks", () => {
		const created = applyTodo(emptyState(), { action: "create", subject: "Write tests" }, 1);
		assert.equal(created.op.kind, "create");
		assert.equal(formatContent(created.op, created.state), "Created #1: Write tests (pending)");
		const started = applyTodo(created.state, { action: "update", id: 1, status: "in_progress", activeForm: "writing tests" }, 2);
		assert.equal(formatContent(started.op, started.state), "Updated #1 (pending → in_progress)");
		const done = applyTodo(started.state, { action: "update", id: 1, status: "completed" }, 3);
		assert.equal(formatContent(done.op, done.state), "Updated #1 (in_progress → completed)");
		assert.equal(isTransitionValid("completed", "in_progress"), false);
		const illegal = applyTodo(done.state, { action: "update", id: 1, status: "in_progress" }, 4);
		assert.equal(illegal.op.kind, "error");
		const deleted = applyTodo(done.state, { action: "delete", id: 1 }, 5);
		assert.equal(formatContent(deleted.op, deleted.state), "Deleted #1: Write tests");
		assert.equal(formatContent(applyTodo(deleted.state, { action: "list" }, 6).op, deleted.state), "No tasks");
	});

	it("keeps blockedBy links, rejects cycles and resolves batch refs", () => {
		const batch = applyTodo(
			emptyState(),
			{
				action: "batch",
				ops: [
					{ action: "create", ref: "a", subject: "First" },
					{ action: "create", ref: "b", subject: "Second", blockedBy: ["a"] },
					{ action: "update", id: "b", status: "in_progress" },
				],
			},
			1,
		);
		assert.equal(batch.op.kind, "batch");
		assert.equal(batch.state.tasks.length, 2);
		assert.deepEqual(batch.state.tasks[1]?.blockedBy, [1]);
		assert.equal(formatContent(batch.op, batch.state).split("\n")[0], "Batch: 2 created, 1 updated, 0 deleted");
		const cycle = applyTodo(batch.state, { action: "update", id: 1, addBlockedBy: [2] }, 2);
		assert.equal(cycle.op.kind, "error");
		assert.equal(changesState(cycle.op), false);
		const list = applyTodo(batch.state, { action: "list" }, 2);
		assert.equal(formatContent(list.op, list.state).includes("⛓ #1"), true);
	});

	it("renders the open-task block and declares iterable hooks/tools/sections", () => {
		const state = applyTodo(applyTodo(emptyState(), { action: "create", subject: "A" }, 1).state, { action: "create", subject: "B" }, 2).state;
		const block = renderOpenTasks(state);
		assert.ok(block !== undefined && block.includes("- #1 [pending] \"A\""));
		assert.equal(renderOpenTasks(emptyState()), undefined);
		const extension = defineExtension({
			name: todosPlugin.id("agent"),
			tools: todoTools(),
			sections: [section("todos", () => undefined)],
		});
		assert.ok(Array.isArray(extension.tools));
		assert.ok(Array.isArray(extension.sections));
		assert.ok(TodoDoc !== undefined);
		// Applying two mutations to the same state sequentially keeps both (the tool serializes them in one commit).
		const first = applyTodo(emptyState(), { action: "create", subject: "One" }, 1);
		const second = applyTodo(first.state, { action: "create", subject: "Two" }, 2);
		assert.deepEqual(second.state.tasks.map((t) => t.id), [1, 2]);
	});
});
