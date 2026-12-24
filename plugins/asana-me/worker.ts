import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate } from "./gate.ts";
import { asanaPlugin } from "./plugin.ts";
import { asanaTools, GUIDANCE } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the Asana tools while the plugin is on.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: asanaPlugin.id("agent"),
			tools: asanaTools(),
			hooks: [approvalGate()],
			sections: [section("asana", () => GUIDANCE)],
		}),
	]);
});
