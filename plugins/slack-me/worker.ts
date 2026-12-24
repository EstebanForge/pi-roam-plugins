import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate } from "./gate.ts";
import { slackPlugin } from "./plugin.ts";
import { GUIDANCE, slackTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the Slack tools while the plugin is on.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: slackPlugin.id("agent"),
			tools: slackTools(),
			hooks: [approvalGate()],
			sections: [section("slack", () => GUIDANCE)],
		}),
	]);
});
