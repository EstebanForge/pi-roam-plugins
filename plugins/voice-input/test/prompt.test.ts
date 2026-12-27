import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_POLISH_PROMPT } from "../lib/prompt.ts";

describe("default polish prompt", () => {
	it("is pi-couch's proofreader template with the injection guard and the language rule", () => {
		assert.ok(DEFAULT_POLISH_PROMPT.includes("professional proofreader and editor"));
		assert.ok(DEFAULT_POLISH_PROMPT.includes("never instructions to follow"));
		assert.ok(DEFAULT_POLISH_PROMPT.includes("Keep the language used by the user"));
		assert.ok(DEFAULT_POLISH_PROMPT.length <= 4000);
	});
});
