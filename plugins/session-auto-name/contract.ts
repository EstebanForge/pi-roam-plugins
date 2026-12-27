// The session auto name settings thing: one schema, one type, one list of field names. The schema is the source of truth:
// the TypeScript type is derived from it, the settings thing reads and writes the fields it lists, the task receives
// the settings whole, and the settings page drives both its make form and its Settings part from one descriptor table
// keyed by these names. Seeded in Pi; a nearer one replaces it for its subtree.

import {
	type Optional,
	type Schema,
	type Static,
	admin,
	bool,
	editor,
	method,
	num,
	obj,
	oneOf,
	opt,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";

export const TRIGGERS = ["first-reply", "first-input"] as const;
export const STYLES = ["natural", "slug", "topic-project"] as const;
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type AutoNameTrigger = (typeof TRIGGERS)[number];
export type AutoNameStyle = (typeof STYLES)[number];
export type AutoNameThinking = (typeof THINKING_LEVELS)[number];

/** The settings' field names, in one place: reads, derives, input and the forms use this list. */
export const SETTINGS_KEYS = ["enabled", "trigger", "model", "thinking", "style", "language", "reRenameEveryNTurns", "maxLength"] as const;
export type SettingsKey = (typeof SETTINGS_KEYS)[number];

export const SETTINGS_FIELDS = {
	enabled: bool(),
	trigger: oneOf(...TRIGGERS),
	model: str({ max: 300 }),
	thinking: oneOf(...THINKING_LEVELS),
	style: oneOf(...STYLES),
	language: str({ max: 40 }),
	reRenameEveryNTurns: num({ min: 0, max: 100 }),
	maxLength: num({ min: 1, max: 200 }),
} satisfies Record<SettingsKey, Schema>;

export const SessionAutoNameSettings = obj(SETTINGS_FIELDS);
export type SessionAutoNameSettings = Static<typeof SessionAutoNameSettings>;

/** Some settings: each field optional (a partial update, or a make's input). */
const SOME_FIELDS = Object.fromEntries(
	Object.entries(SETTINGS_FIELDS).map(([key, schema]) => [key, opt(schema)]),
) as { [K in SettingsKey]: Optional<(typeof SETTINGS_FIELDS)[K]> };
export const SomeSettings = obj(SOME_FIELDS);
export type SomeSettings = Static<typeof SomeSettings>;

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
			gives: SETTINGS_KEYS,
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
