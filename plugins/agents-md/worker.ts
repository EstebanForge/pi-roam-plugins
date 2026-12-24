import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CompactionTask, defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { agentsHomeSection } from "./agents-md.ts";
import { injectNestedAgents, NestedCache } from "./nested.ts";
import { agentsMdPlugin } from "./plugin.ts";

/** Pi Roam's default tool result cap (`DEFAULT_MAX_BYTES`): injected text must fit under it. */
const MAX_RESULT_BYTES = 50 * 1024;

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
							// Only inject what still fits the read result's 50 KB cap; a directory is marked injected only when its
							// text went in, so a result the harness would cut never loses it silently.
							const outputBytes = output.reduce((sum, item) => sum + (item.type === "text" ? Buffer.byteLength(item.text, "utf-8") : 0), 0);
							const available = MAX_RESULT_BYTES - outputBytes - 512;
							if (available < 256) return undefined;
							const injection = await injectNestedAgents({
								env,
								filePath: path,
								rootDir: env.cwd,
								cache,
								sessionKey: String(api.conversationId),
								context,
								config: { maxBytesPerRead: available },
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
