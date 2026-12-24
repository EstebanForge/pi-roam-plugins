import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { questionGate } from "../gate.ts";
import { askUserQuestionPlugin } from "../plugin.ts";
import { askUserQuestionTools } from "../tools.ts";

describe("ask-user-question extension", () => {
	it("declares hooks and tools as arrays the harness can iterate", () => {
		const extension = defineExtension({
			name: askUserQuestionPlugin.id("agent"),
			hooks: questionGate(),
			tools: askUserQuestionTools(),
		});
		assert.ok(Array.isArray(extension.hooks));
		assert.ok(Array.isArray(extension.tools));
		for (const hook of extension.hooks ?? []) {
			assert.equal(typeof hook.task, "string");
			assert.equal(typeof hook.handlers, "object");
		}
		assert.equal(extension.tools?.[0]?.name, "ask_user_question");
	});
});
