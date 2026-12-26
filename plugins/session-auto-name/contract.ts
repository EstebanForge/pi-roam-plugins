// The session auto name settings thing: one switch, the trigger, the naming model, thinking, style, language, the
// re-rename interval and the name length cap. Seeded in Pi; a nearer one replaces it for its subtree.

import { admin, bool, editor, method, num, obj, oneOf, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = {
	enabled: bool(),
	trigger: oneOf("first-reply", "first-input"),
	model: str({ max: 300 }),
	thinking: oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max"),
	style: oneOf("natural", "slug", "topic-project"),
	language: str({ max: 40 }),
	reRenameEveryNTurns: num({ min: 0, max: 100 }),
	maxLength: num({ min: 1, max: 200 }),
};

export const SessionAutoNameSettings = obj(SETTINGS_FIELDS);
export type SessionAutoNameSettings = {
	enabled: boolean;
	trigger: "first-reply" | "first-input";
	model: string;
	thinking: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
	style: "natural" | "slug" | "topic-project";
	language: string;
	reRenameEveryNTurns: number;
	maxLength: number;
};

export const SomeSettings = obj({
	enabled: opt(bool()),
	trigger: opt(oneOf("first-reply", "first-input")),
	model: opt(str({ max: 300 })),
	thinking: opt(oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max")),
	style: opt(oneOf("natural", "slug", "topic-project")),
	language: opt(str({ max: 40 })),
	reRenameEveryNTurns: opt(num({ min: 0, max: 100 })),
	maxLength: opt(num({ min: 1, max: 200 })),
});
export type SomeSettings = {
	enabled?: boolean;
	trigger?: "first-reply" | "first-input";
	model?: string;
	thinking?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
	style?: "natural" | "slug" | "topic-project";
	language?: string;
	reRenameEveryNTurns?: number;
	maxLength?: number;
};

export const SessionAutoNameSettingsKind = sessionAutoNamePlugin.thing("settings", {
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
			gives: ["enabled", "trigger", "model", "thinking", "style", "language", "reRenameEveryNTurns", "maxLength"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Session auto name", input: {} },
});
