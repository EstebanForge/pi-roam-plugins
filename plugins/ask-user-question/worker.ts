import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { questionGate } from "./gate.ts";
import { askUserQuestionPlugin } from "./plugin.ts";
import { askUserQuestionTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the ask_user_question tool and its request gate.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: askUserQuestionPlugin.id("agent"),
			hooks: questionGate(),
			tools: askUserQuestionTools(),
		}),
	]);
});
