import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { withTicks } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { AtlassianToolsKind } from "./contract.ts";
import { approvalGate } from "./gate.ts";
import { atlassianPlugin } from "./plugin.ts";
import { enabledTools, GUIDANCE, toTool } from "./tools.ts";

export default defineFacet((_host, self) => {
	// A part of the Atlassian tools thing: the nearest held thing's switches decide which groups' tools the agents get.
	thingHarness(self, AtlassianToolsKind, (things) => {
		const nearest = things.at(-1);
		const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
		if (read === undefined) return {};
		const switches = {
			jira: read.jira.value,
			jiraSoftware: read.jiraSoftware.value,
			confluence: read.confluence.value,
		};
		return {
			tools: enabledTools(switches).map((def) => toTool(def)),
			hooks: [approvalGate()],
			prompt: [section("atlassian", () => GUIDANCE)],
			// A switch flip gives the part again, so the next request offers the new tool set.
			again: againWhen([read.jira, read.jiraSoftware, read.confluence], (on) => on),
		};
	});
});
