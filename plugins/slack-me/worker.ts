import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate } from "./gate.ts";
import { slackPlugin } from "./plugin.ts";
import { GUIDANCE, slackTools } from "./tools.ts";

export default defineFacet((host) => {
	// Always installed: every conversation gets the Slack tools while the plugin is on.
	contribute(host, slackPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: slackPlugin.id("agent"),
				tools: slackTools(harness),
				hooks: [approvalGate(harness)],
				sections: [section("slack", () => GUIDANCE)],
			}),
		]);
	});
});
