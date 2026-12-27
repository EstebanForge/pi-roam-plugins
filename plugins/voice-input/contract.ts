// The voice input settings thing: one schema, one type, one list of field names. Seeded in Pi; a nearer one replaces
// it for its subtree. The sidecar address and the polish pass live here; the model's API key stays in the Pi server's
// environment, named by `keyEnv`, never in the thing's state.

import { admin, bool, editor, method, obj, opt, type Static, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { voiceInputPlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = {
	sidecar: str({ max: 300 }),
	polish: bool(),
	polishModel: str({ max: 200 }),
	keyEnv: str({ max: 100 }),
	prompt: str({ max: 4000 }),
};

export const VoiceInputSettings = obj(SETTINGS_FIELDS);
export type VoiceInputSettings = Static<typeof VoiceInputSettings>;

/** The settings' field names, in one place: reads, derives and the forms use this list. */
export const SETTINGS_KEYS = Object.keys(SETTINGS_FIELDS) as readonly (keyof VoiceInputSettings)[];

/** Some settings: each field optional (a partial update, or a make's input). */
const SOME_FIELDS = Object.fromEntries(
	Object.entries(SETTINGS_FIELDS).map(([key, schema]) => [key, opt(schema)]),
) as unknown as typeof SETTINGS_FIELDS;
export const SomeSettings = obj(SOME_FIELDS);
export type SomeSettings = { [K in keyof VoiceInputSettings]?: VoiceInputSettings[K] };

export const VoiceInputSettingsKind = voiceInputPlugin.thing("settings", {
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
			gives: [...SETTINGS_KEYS],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Voice input", input: {} },
});
