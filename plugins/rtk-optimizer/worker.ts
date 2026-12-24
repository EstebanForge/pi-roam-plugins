import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { rtkHooks, serverMachineCheck } from "./hooks.ts";
import { rtkOptimizerPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	// Always installed: every bash call is rewritten when rtk can and the session runs on this machine, and every
	// noisy result is compacted.
	contribute(host, rtkOptimizerPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({ name: rtkOptimizerPlugin.id("agent"), hooks: rtkHooks(undefined, serverMachineCheck(harness)) }),
		]);
	});
});
