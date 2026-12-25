import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { backgroundBashPlugin } from "./plugin.ts";
import { backgroundBashTools, GUIDANCE } from "./tools.ts";
import { BgWatchTask } from "./watch-task.ts";

export default defineFacet((host) => {
	// Always installed: every conversation gets the background bash tools, the job watcher task and the guidance.
	contribute(host, backgroundBashPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: backgroundBashPlugin.id("agent"),
				tools: backgroundBashTools(harness),
				tasks: [BgWatchTask],
				sections: [section("background_bash", () => GUIDANCE)],
			}),
		]);
	});
});
