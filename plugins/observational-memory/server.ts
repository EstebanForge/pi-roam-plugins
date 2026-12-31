import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import { ObservationalSettings, ObservationalSettingsKind } from "./contract.ts";
import { observationalPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, each change in the value's
 * transaction, retired with its thing by the base. */
const SettingsValue = observationalPlugin.thingValue(ObservationalSettingsKind, "values", {
	version: 1,
	schema: ObservationalSettings,
	empty: DEFAULTS,
});

function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

function validateSettings(next: ObservationalSettings): ObservationalSettings {
	if (next.observationsPoolTargetTokens > next.observationsPoolMaxTokens) {
		throw invalid(
			"args",
			`observationsPoolTargetTokens (${next.observationsPoolTargetTokens}) must not exceed observationsPoolMaxTokens (${next.observationsPoolMaxTokens})`,
		);
	}
	return next;
}

export default defineFacet((host, _self) => {
	thingServer(host, ObservationalSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				observeAfterTokens: () => self.derive([stored], ([s]) => s.observeAfterTokens),
				reflectAfterTokens: () => self.derive([stored], ([s]) => s.reflectAfterTokens),
				observationsPoolMaxTokens: () => self.derive([stored], ([s]) => s.observationsPoolMaxTokens),
				observationsPoolTargetTokens: () => self.derive([stored], ([s]) => s.observationsPoolTargetTokens),
				agentMaxTokens: () => self.derive([stored], ([s]) => s.agentMaxTokens),
				passive: () => self.derive([stored], ([s]) => s.passive),
				model: () => self.derive([stored], ([s]) => s.model),
				set: async (change, ctx) => {
					await value.update((now) => validateSettings({ ...now, ...defined(change) }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await SettingsValue.start(thing, validateSettings({ ...DEFAULTS, ...defined(input) }), ctx);
		},
	});
});
