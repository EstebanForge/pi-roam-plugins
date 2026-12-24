import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { askPeerPlugin } from "./plugin.ts";
import { askTools } from "./tools.ts";

export default defineFacet((host) => {
	// A host-lifetime object: the SessionHarness registry is read from it (the working folder of the session).
	contribute(host, askPeerPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: askPeerPlugin.id("agent"),
				tools: askTools(harness),
			}),
		]);
	});
});
