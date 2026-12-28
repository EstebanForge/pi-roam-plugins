// The artifacts plugin on a session's worker: the `artifact` tool, installed always in every conversation while the
// plugin is on. The tool is direct (the model calls it) and declares the artifact in the session's store through the
// server's `Artifacts` contract.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { artifactsPlugin } from "./plugin.ts";
import { artifactTool } from "./tools.ts";

export default defineFacet((host) => {
	contribute(host, artifactsPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({ name: artifactsPlugin.id("agent"), tools: [artifactTool(harness)] }),
		]);
	});
});
