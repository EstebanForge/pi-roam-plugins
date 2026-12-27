// The agentmemory plugin on a session's worker: a part of the `Agent memory` settings thing. The nearest held thing's
// settings decide auto-start, npx fallback, automatic recall and its limit, and observe at run end; the part gives
// the four tools, the recall/observe hooks, the delete approval gate and the prompt guidance section. With no thing
// held the defaults apply.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { withTicks } from "@earendil-works/pi-roam/v1";
import { section } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULTS } from "./config.ts";
import { AgentMemorySettingsKind } from "./contract.ts";
import { deleteGate } from "./gate.ts";
import { agentMemoryHooks } from "./hooks.ts";
import { agentMemoryPlugin } from "./plugin.ts";
import { agentMemoryTools, TOOL_GUIDANCE } from "./tools.ts";

export default defineFacet((host) => {
	// A host-lifetime object: the SessionHarness registry is read from it (the session's working folder for observe).
	contribute(host, agentMemoryPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		thingHarness(part as never, AgentMemorySettingsKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			const settings =
				read === undefined
					? DEFAULTS
					: {
							autostart: read.autostart.value,
							npxFallback: read.npxFallback.value,
							autoRecall: read.autoRecall.value,
							recallLimit: read.recallLimit.value,
							observe: read.observe.value,
						};
			return {
				tools: agentMemoryTools(settings),
				hooks: [...deleteGate(), ...agentMemoryHooks(settings, harness)],
				prompt: [section("agentmemory", () => TOOL_GUIDANCE)],
				again:
					read === undefined
						? undefined
						: againWhen<unknown, unknown>([read.autostart, read.npxFallback, read.autoRecall, read.recallLimit, read.observe], (value) => value),
			};
		});
	});
});
