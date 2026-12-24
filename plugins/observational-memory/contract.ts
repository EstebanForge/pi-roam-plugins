import { admin, bool, editor, method, num, obj, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { observationalPlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = {
	observeAfterTokens: num({ min: 1_000, max: 1_000_000 }),
	reflectAfterTokens: num({ min: 1_000, max: 1_000_000 }),
	observationsPoolMaxTokens: num({ min: 1_000, max: 500_000 }),
	observationsPoolTargetTokens: num({ min: 500, max: 500_000 }),
	agentMaxTokens: num({ min: 1_000, max: 128_000 }),
	passive: bool(),
	model: str({ max: 300 }),
};

/** The observational memory settings, as one value. */
export const ObservationalSettings = obj(SETTINGS_FIELDS);
export type ObservationalSettings = {
	observeAfterTokens: number;
	reflectAfterTokens: number;
	observationsPoolMaxTokens: number;
	observationsPoolTargetTokens: number;
	agentMaxTokens: number;
	passive: boolean;
	model: string;
};

/** Some settings: those left out stay as they are (or start at their default, at a make). */
export const SomeSettings = obj({
	observeAfterTokens: opt(num({ min: 1_000, max: 1_000_000 })),
	reflectAfterTokens: opt(num({ min: 1_000, max: 1_000_000 })),
	observationsPoolMaxTokens: opt(num({ min: 1_000, max: 500_000 })),
	observationsPoolTargetTokens: opt(num({ min: 500, max: 500_000 })),
	agentMaxTokens: opt(num({ min: 1_000, max: 128_000 })),
	passive: opt(bool()),
	model: opt(str({ max: 300 })),
});
export type SomeSettings = {
	observeAfterTokens?: number;
	reflectAfterTokens?: number;
	observationsPoolMaxTokens?: number;
	observationsPoolTargetTokens?: number;
	agentMaxTokens?: number;
	passive?: boolean;
	model?: string;
};

/**
 * Observational memory settings: the tokens that trigger the observer and the reflector, the observation pool cap and
 * target, the memory agents' output budget, `passive`, and the memory agents' model (`provider/id`; empty: the
 * session's). Read gives them; Edit changes them (`set`), a person's at Editor, the agents' only at Admin. Seeded in
 * Pi; a nearer one replaces it for its subtree (`override`).
 */
export const ObservationalSettingsKind = observationalPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: SETTINGS_FIELDS,
	methods: {
		/** Sets the settings given; the others stay. */
		set: method(SomeSettings),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: [
				"observeAfterTokens",
				"reflectAfterTokens",
				"observationsPoolMaxTokens",
				"observationsPoolTargetTokens",
				"agentMaxTokens",
				"passive",
				"model",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Observational memory", input: {} },
});
