import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { rtkHooks } from "./hooks.ts";
import { rtkOptimizerPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	// Always installed: every bash call is rewritten when rtk can and every noisy result is compacted.
	self.contribute(HarnessPlugins, [
		defineExtension({ name: rtkOptimizerPlugin.id("agent"), hooks: rtkHooks() }),
	]);
});
