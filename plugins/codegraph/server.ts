import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import { CodeGraphSettings, CodeGraphSettingsKind } from "./contract.ts";
import { codegraphPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = codegraphPlugin.thingValue(CodeGraphSettingsKind, "values", {
	version: 1,
	schema: CodeGraphSettings,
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
	thingServer(host, CodeGraphSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				autoIndex: () => self.derive([stored], ([s]) => s.autoIndex),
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
