// The CodeGraph settings thing: `autoIndex` lets the startup gate create a missing .codegraph index; an existing index
// is always kept fresh (sync on drift, rebuild on corruption) regardless of the setting.

import { admin, bool, editor, method, obj, opt, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { codegraphPlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = { autoIndex: bool() };

export const CodeGraphSettings = obj(SETTINGS_FIELDS);
export type CodeGraphSettings = { autoIndex: boolean };

export const SomeSettings = obj({ autoIndex: opt(bool()) });
export type SomeSettings = { autoIndex?: boolean };

export const CodeGraphSettingsKind = codegraphPlugin.thing("settings", {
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
			gives: ["autoIndex"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "CodeGraph settings", input: {} },
});
