// The session's todo list, one Durable conversation document: the tasks (pending, in_progress, completed or a deleted
// tombstone) with their blockedBy links, and the next task id. The todo tool writes it; the prompt section reads it.

import type { JsonObject, JsonValue } from "@earendil-works/pi-roam/v1";
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { todosPlugin } from "./plugin.ts";

export const TASK_STATUSES = ["pending", "in_progress", "completed", "deleted"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Task = {
	id: number;
	subject: string;
	status: TaskStatus;
	createdAt: number;
	completedAt?: number;
	group?: string;
	description?: string;
	activeForm?: string;
	blockedBy?: number[];
	owner?: string;
	metadata?: Record<string, JsonValue>;
};

export type TodoState = { tasks: Task[]; nextId: number };

export const TodoDoc = defineDoc<TodoState>({
	kind: todosPlugin.id("todos"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ tasks: [], nextId: 1 }),
	checkpointWhen: () => true,
});

export function emptyState(): TodoState {
	return { tasks: [], nextId: 1 };
}

export type { JsonObject };
