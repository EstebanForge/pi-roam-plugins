import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import { SessionAutoNameSettings, SessionAutoNameSettingsKind } from "./contract.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = sessionAutoNamePlugin.thingValue(SessionAutoNameSettingsKind, "values", {
	version: 1,
	schema: SessionAutoNameSettings,
	empty: DEFAULTS,
});

function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

export default defineFacet((host, self) => {
	thingServer(host, SessionAutoNameSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				enabled: () => self.derive([stored], ([s]) => s.enabled),
				trigger: () => self.derive([stored], ([s]) => s.trigger),
				model: () => self.derive([stored], ([s]) => s.model),
				thinking: () => self.derive([stored], ([s]) => s.thinking),
				style: () => self.derive([stored], ([s]) => s.style),
				language: () => self.derive([stored], ([s]) => s.language),
				reRenameEveryNTurns: () => self.derive([stored], ([s]) => s.reRenameEveryNTurns),
				maxLength: () => self.derive([stored], ([s]) => s.maxLength),
				set: async (change, ctx) => {
					await value.update((now) => ({ ...now, ...defined(change) }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await SettingsValue.start(thing, { ...DEFAULTS, ...defined(input) }, ctx);
		},
	});
});
