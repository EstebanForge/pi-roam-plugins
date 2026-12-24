import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate } from "./gate.ts";
import { atlassianPlugin } from "./plugin.ts";
import { atlassianTools, GUIDANCE } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the Atlassian tools while the plugin is on.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: atlassianPlugin.id("agent"),
			tools: atlassianTools(),
			hooks: [approvalGate()],
			sections: [section("atlassian", () => GUIDANCE)],
		}),
	]);
});
