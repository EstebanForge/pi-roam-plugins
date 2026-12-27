import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type ApprovalGatePolicy,
	ApprovalAnswerSchema,
	ApprovalInputSchema,
	approvalGate,
	approved,
	decisionOf,
	MAX_SUMMARY_CHARS,
} from "../index.ts";

describe("approval decisions", () => {
	it("reads a resolved answer with or without an edited draft", () => {
		assert.deepEqual(decisionOf({ status: "resolved", result: { allow: true } }), { allow: true });
		assert.deepEqual(decisionOf({ status: "resolved", result: { allow: true, text: "edited" } }), { allow: true, text: "edited" });
		assert.deepEqual(decisionOf({ status: "resolved", result: { allow: false } }), { allow: false });
		assert.deepEqual(decisionOf({ status: "declined" }), { allow: false });
		assert.deepEqual(decisionOf({ status: "expired" }), { allow: false });
		assert.deepEqual(decisionOf({ status: "resolved", result: null }), { allow: false });
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
	});
});

describe("approval schemas", () => {
	it("declares the shared input and answer shapes and caps the summary", () => {
		const input = ApprovalInputSchema as unknown as {
			properties: Record<string, { maxLength?: number }>;
			required: string[];
		};
		assert.deepEqual(Object.keys(input.properties).sort(), ["draft", "draftLabel", "field", "summary", "title", "tool"]);
		assert.deepEqual([...input.required].sort(), ["summary", "title", "tool"]);
		assert.equal(input.properties.summary?.maxLength, MAX_SUMMARY_CHARS);
		const answer = ApprovalAnswerSchema as unknown as {
			properties: Record<string, { maxLength?: number }>;
			required: string[];
		};
		assert.deepEqual(Object.keys(answer.properties).sort(), ["allow", "text"]);
		assert.deepEqual(answer.required, ["allow"]);
	});
});

describe("approval gate hook", () => {
	it("builds a ToolTask hook from a plugin policy", () => {
		const policy: ApprovalGatePolicy = {
			plugin: "test-plugin",
			asked: "test-plugin.asked",
			request: { name: "test.approval", input: ApprovalInputSchema } as never,
			why: "The agent wants to write as you.",
			noun: "test write",
			questionFor: (name) => (name === "write" ? { tool: name, title: "Write", summary: "details" } : undefined),
		};
		const gate = approvalGate(policy);
		assert.equal(typeof gate, "object");
		assert.equal(gate === undefined || gate === null, false);
	});
});
