import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { loadConfig } from "./config.ts";
import { webProvidersPlugin } from "./plugin.ts";
import { guidelinesText, webTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Built from ~/.pi/agent/web-providers.json at load; the tools reload the config on every call, so key and mapping
	// changes apply without a reload (a newly mapped tool needs one).
	const config = loadConfig();
	const guidelines = guidelinesText(config);
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: webProvidersPlugin.id("agent"),
			tools: webTools(config),
			...(guidelines === undefined ? {} : { sections: [section("web_providers", () => guidelines)] }),
		}),
	]);
});
