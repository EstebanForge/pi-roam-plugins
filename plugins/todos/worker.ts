import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { TodoDoc } from "./contract.ts";
import { renderOpenTasks } from "./lib/tasks.ts";
import { todosPlugin } from "./plugin.ts";
import { todoTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation gets the todo tool and its open-task prompt section.
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: todosPlugin.id("agent"),
			tools: todoTools(),
			sections: [
				section("todos", async (input, context) => {
					const state = await input.read.snapshot(TodoDoc, input.conversationId, context);
					return renderOpenTasks(state);
				}),
			],
		}),
	]);
});
