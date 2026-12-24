// The agentmemory settings thing and the memory_delete approval request: deleting a memory, a whole session or
// observations is destructive, so the tool's call raises a request and parks until a person approves or declines.

import { admin, bool, editor, method, num, obj, opt, participant, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { agentMemoryPlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = {
	autostart: bool(),
	npxFallback: bool(),
	autoRecall: bool(),
	recallLimit: num({ min: 1, max: 10 }),
	observe: bool(),
};

export const AgentMemorySettings = obj(SETTINGS_FIELDS);
export type AgentMemorySettings = {
	autostart: boolean;
	npxFallback: boolean;
	autoRecall: boolean;
	recallLimit: number;
	observe: boolean;
};

export const SomeSettings = obj({
	autostart: opt(bool()),
	npxFallback: opt(bool()),
	autoRecall: opt(bool()),
	recallLimit: opt(num({ min: 1, max: 10 })),
	observe: opt(bool()),
});
export type SomeSettings = {
	autostart?: boolean;
	npxFallback?: boolean;
	autoRecall?: boolean;
	recallLimit?: number;
	observe?: boolean;
};

/**
 * Agent memory settings: auto-start of a local server, npx fallback, automatic recall of the user's message before
 * each request and how many memories it injects, and observe at run end. Seeded in Pi; a nearer one replaces it for
 * its subtree (`override`).
 */
export const AgentMemorySettingsKind = agentMemoryPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: SETTINGS_FIELDS,
	methods: {
		set: method(SomeSettings),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: ["autostart", "npxFallback", "autoRecall", "recallLimit", "observe"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Agent memory", input: {} },
});

/** The memory_delete approval input: what will be removed and why. */
export const DeleteInput = obj({
	kind: str({ max: 40 }),
	id: str({ max: 300 }),
	observationIds: opt(str({ max: 4000 })),
	reason: opt(str({ max: 1000 })),
});

/** The approval answer: allow (or not), and the reason when declined. */
export const DeleteAnswer = obj({ allow: bool(), why: opt(str({ max: 1000 })) });

export type DeleteInput = { kind: string; id: string; observationIds?: string; reason?: string };
export type DeleteAnswer = { allow: boolean; why?: string };

/** A person approves or declines a memory_delete call on its card. */
export const MemoryDeleteApproval = agentMemoryPlugin.request("delete", {
	version: 1,
	input: DeleteInput,
	answer: DeleteAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approveDelete"),
	describe: ({ kind, id }) => `${kind} ${id}`,
	waiting: messages.message("waiting"),
});
