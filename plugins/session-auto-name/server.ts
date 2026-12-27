import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import { SessionAutoNameSettings, SessionAutoNameSettingsKind, SETTINGS_KEYS } from "./contract.ts";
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
			const fields: Record<string, unknown> = {};
			for (const key of SETTINGS_KEYS) fields[key] = () => self.derive([stored], ([s]) => s[key]);
			return {
				...fields,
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
