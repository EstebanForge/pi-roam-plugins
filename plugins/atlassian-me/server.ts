import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveApprovalRequests } from "@estebanforge/pi-roam-approval-core/plugin-server";
import { AtlassianApproval, AtlassianSwitches, AtlassianToolsKind } from "./contract.ts";
import { atlassianPlugin } from "./plugin.ts";

/** Every tool group on: what a thing never written starts with. */
const ALL_ON: AtlassianSwitches = { jira: true, jiraSoftware: true, confluence: true };

/** Each Atlassian tools thing's switches, a value per thing: written by `making` from its input, each change in the
 * value's transaction, retired with its thing by the base. */
const ToolsSwitches = atlassianPlugin.thingValue(AtlassianToolsKind, "switches", {
	version: 1,
	schema: AtlassianSwitches,
	empty: ALL_ON,
});

export default defineFacet((host, self) => {
	serveApprovalRequests(self, AtlassianApproval);
	thingServer(host, AtlassianToolsKind, {
		values: [ToolsSwitches],
		implement: ({ thing, self }) => {
			const value = ToolsSwitches.at(self, thing);
			const stored = value.value;
			return {
				jira: () => self.derive([stored], ([{ jira }]) => jira),
				jiraSoftware: () => self.derive([stored], ([{ jiraSoftware }]) => jiraSoftware),
				confluence: () => self.derive([stored], ([{ confluence }]) => confluence),
				set: async (change, ctx) => {
					await value.update(
						(now) => ({
							jira: change.jira ?? now.jira,
							jiraSoftware: change.jiraSoftware ?? now.jiraSoftware,
							confluence: change.confluence ?? now.confluence,
						}),
						ctx,
					);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await ToolsSwitches.start(
				thing,
				{
					jira: input.jira ?? ALL_ON.jira,
					jiraSoftware: input.jiraSoftware ?? ALL_ON.jiraSoftware,
					confluence: input.confluence ?? ALL_ON.confluence,
				},
				ctx,
			);
		},
	});
});
