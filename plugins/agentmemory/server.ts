import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import { AgentMemorySettings, AgentMemorySettingsKind, MemoryDeleteApproval } from "./contract.ts";
import { agentMemoryPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = agentMemoryPlugin.thingValue(AgentMemorySettingsKind, "values", {
	version: 1,
	schema: AgentMemorySettings,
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
	serveRequestTypes(self, [MemoryDeleteApproval]);
	thingServer(host, AgentMemorySettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				autostart: () => self.derive([stored], ([s]) => s.autostart),
				npxFallback: () => self.derive([stored], ([s]) => s.npxFallback),
				autoRecall: () => self.derive([stored], ([s]) => s.autoRecall),
				recallLimit: () => self.derive([stored], ([s]) => s.recallLimit),
				observe: () => self.derive([stored], ([s]) => s.observe),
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
