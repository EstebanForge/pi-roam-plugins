import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CompactionTask, defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { agentsHomeSection } from "./agents-md.ts";
import { injectNestedAgents, NestedCache } from "./nested.ts";
import { agentsMdPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	// A host-lifetime object: the registry is read from it, and the cache outlives each part call.
	contribute(host, agentsMdPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		const cache = new NestedCache();
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: agentsMdPlugin.id("agent"),
				sections: [agentsHomeSection()],
				hooks: [
					hook(ToolTask, {
						afterTool: async (call, result, api, context) => {
							// Nested calls feed a program, not the model: leave them as they are.
							if (call.parent !== undefined || call.name !== "read" || result.isError === true) return undefined;
							const output = result.output;
							if (output === undefined || !output.some((item) => item.type === "text")) return undefined;
							const path = call.arguments["path"];
							if (typeof path !== "string" || path.length === 0) return undefined;
							const open = harness.value;
							if (open === undefined) return undefined;
							const location = await open.location(conversationKey(api.conversationId), context);
							const env = location === undefined ? undefined : await open.env(location, context);
							if (env === undefined) return undefined;
							const injection = await injectNestedAgents({
								env,
								filePath: path,
								rootDir: env.cwd,
								cache,
								sessionKey: String(api.conversationId),
								context,
							});
							if (injection.injectedText === "") return undefined;
							return { ...result, output: [...output, { type: "text", text: injection.injectedText }] };
						},
					}),
					hook(CompactionTask, {
						beforeCompact: (_compaction, api) => {
							cache.clear(String(api.conversationId));
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});
