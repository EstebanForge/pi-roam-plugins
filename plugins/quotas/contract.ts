// Quotas' names, as data every facet imports:
//
// - the settings thing (`estebanforge.quotas.settings`): seeded in Pi, overridable per place. `enabled` lists the
//   providers shown on the quota page and `order` their display order; all are off by default.
// - the app (`estebanforge.quotas.app`): the Quotas page.
// - the state route: the effective settings plus the cached quota snapshot.

import { admin, arr, editor, method, obj, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { quotasPlugin } from "./plugin.ts";

/** The app drawing the Quotas page. */
export const QuotasApp = quotasPlugin.app("app");

/** The settings as one value. */
export const QuotasSettings = obj({
	enabled: arr(str()),
	order: arr(str()),
});
export type QuotasSettings = {
	enabled: string[];
	order: string[];
};

/** Some settings: those left out stay as they are. */
export const SomeSettings = obj({
	enabled: opt(arr(str())),
	order: opt(arr(str())),
});
export type SomeSettings = {
	enabled?: string[];
	order?: string[];
};

/**
 * Quotas settings: which providers show on the quota page and their order. Read gives them; Edit changes them
 * (`set`), a person's at Editor, the agents' only at Admin. Seeded in Pi; a nearer one replaces it for its subtree
 * (`override`).
 */
export const QuotasSettingsKind = quotasPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enabled: arr(str()),
		order: arr(str()),
	},
	methods: {
		/** Sets the settings given; the others stay. */
		set: method(SomeSettings),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["enabled", "order"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Quotas", input: {} },
});
