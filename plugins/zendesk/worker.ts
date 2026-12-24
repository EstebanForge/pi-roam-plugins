import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { zendeskPlugin } from "./plugin.ts";
import { GUIDANCE, zendeskTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the Zendesk tools while the plugin is on.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: zendeskPlugin.id("agent"),
			tools: zendeskTools(),
			sections: [section("zendesk", () => GUIDANCE)],
		}),
	]);
});
