import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate } from "./gate.ts";
import { asanaPlugin } from "./plugin.ts";
import { asanaTools, GUIDANCE } from "./tools.ts";

export default defineFacet((host) => {
	// Always installed: every conversation gets the Asana tools while the plugin is on.
	contribute(host, asanaPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: asanaPlugin.id("agent"),
				tools: asanaTools(harness),
				hooks: [approvalGate(harness)],
				sections: [section("asana", () => GUIDANCE)],
			}),
		]);
	});
});
