import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { approvalGate, shellCommitDenyHook } from "./gate.ts";
import { gitMePlugin } from "./plugin.ts";
import { GUIDANCE, gitMeTools } from "./tools.ts";

export default defineFacet((host) => {
	// A host-lifetime object: the SessionHarness registry is read from it.
	contribute(host, gitMePlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: gitMePlugin.id("agent"),
				tools: gitMeTools(harness),
				hooks: [shellCommitDenyHook(), approvalGate(harness)],
				sections: [section("git_me", () => GUIDANCE)],
			}),
		]);
	});
});
