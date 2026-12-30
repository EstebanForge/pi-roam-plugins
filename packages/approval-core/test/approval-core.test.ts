import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plugin } from "@earendil-works/pi-roam/v1";
import { hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { defineApprovalRequest } from "../plugin.ts";
import { defineApprovalServerFacet } from "../plugin-server.ts";
import { defineApprovalWorkerFacet } from "../plugin-worker.ts";
import {
	type ApprovalGatePolicy,
	ApprovalAnswerSchema,
	ApprovalInputSchema,
	approvalGate,
	approved,
	decisionOf,
	isDestructiveTool,
	MAX_SUMMARY_CHARS,
	parseApprovalResult,
	parseApprovalSummary,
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

describe("approval gate beforeTool", () => {
	type Hook = { handlers: { beforeTool: (call: unknown, api: unknown, context: unknown) => Promise<unknown> } };
	const harness = { value: { location: async () => ({ folder: "/repo" }), env: async () => ({ cwd: "/repo" }) } };

	function policy(overrides: Partial<ApprovalGatePolicy> = {}): ApprovalGatePolicy {
		return {
			plugin: "test-plugin",
			asked: "test-plugin.asked",
			request: { name: "test.approval", input: ApprovalInputSchema } as never,
			why: "The agent wants to write as you.",
			noun: "test write",
			questionFor: (name, args) =>
				name === "write"
					? {
							tool: name,
							title: "Write",
							summary: typeof args.summary === "string" ? args.summary : "details",
							...(typeof args.draft === "string" ? { draft: args.draft, draftLabel: "Draft", field: "text" } : {}),
						}
					: undefined,
			...overrides,
		};
	}

	function api(asked: unknown, settled: unknown) {
		return {
			conversationId: "c1",
			callId: "call1",
			taskId: 1,
			memo: async () => asked,
			readSignal: async () => (settled === undefined ? { kind: "absent" } : { kind: "value", value: settled }),
		};
	}

	const call = (args: Record<string, unknown>) => ({ id: "call1", name: "write", arguments: args });
	const asked = (args: Record<string, unknown>, state?: string) => ({
		request: "req-1",
		args: JSON.stringify(args),
		...(state === undefined ? {} : { state }),
	});

	it("ignores tools that are not gated", async () => {
		const gate = approvalGate(policy()) as unknown as Hook;
		assert.equal(await gate.handlers.beforeTool({ id: "c", name: "read", arguments: {} }, api(undefined, undefined), {}), undefined);
	});

	it("refuses arguments that changed after the person was asked", async () => {
		const gate = approvalGate(policy()) as unknown as Hook;
		const result = (await gate.handlers.beforeTool(call({ summary: "new" }), api(asked({ summary: "old" }), undefined), {})) as { block?: string };
		assert.match(result.block ?? "", /request changed/);
	});

	it("refuses a changed repository state when the policy fingerprints it", async () => {
		let state = "staged b";
		const gate = approvalGate(policy({ stateFingerprint: () => state }), harness as never) as unknown as Hook;
		const args = { summary: "details" };
		const changed = (await gate.handlers.beforeTool(call(args), api(asked(args, "staged a"), undefined), {})) as { block?: string };
		assert.match(changed.block ?? "", /repository state changed/);
		state = "staged a";
		const same = await gate.handlers.beforeTool(call(args), api(asked(args, "staged a"), { status: "resolved", result: { allow: true } }), {});
		assert.equal(same, undefined);
	});

	it("refuses to fingerprint without the session folder instead of using the server's", async () => {
		const gate = approvalGate(policy({ stateFingerprint: () => "state" })) as unknown as Hook;
		const result = (await gate.handlers.beforeTool(call({}), api(undefined, undefined), {})) as { block?: string };
		assert.match(result.block ?? "", /could not resolve the session folder/);
	});

	it("blocks a declined or expired settlement and applies an edited draft on approval", async () => {
		const gate = approvalGate(policy()) as unknown as Hook;
		const args = { summary: "details", draft: "original" };
		const declined = (await gate.handlers.beforeTool(call(args), api(asked(args), { status: "declined" }), {})) as { block?: string };
		assert.equal(declined.block, "A person declined this test write.");
		const expired = (await gate.handlers.beforeTool(call(args), api(asked(args), { status: "expired" }), {})) as { block?: string };
		assert.equal(expired.block, "Nobody approved this test write in time.");
		const approved = (await gate.handlers.beforeTool(
			call(args),
			api(asked(args), { status: "resolved", result: { allow: true, text: "edited" } }),
			{},
		)) as { arguments?: Record<string, unknown> };
		assert.deepEqual(approved.arguments, { summary: "details", draft: "original", text: "edited" });
	});

	it("refuses an oversized summary or draft instead of letting the schema throw", async () => {
		const gate = approvalGate(policy()) as unknown as Hook;
		const big = "x".repeat(MAX_SUMMARY_CHARS + 1);
		const summary = (await gate.handlers.beforeTool(call({ summary: big }), api(undefined, undefined), {})) as { block?: string };
		assert.match(summary.block ?? "", /approval card is too large/);
		const draft = (await gate.handlers.beforeTool(call({ summary: "details", draft: big }), api(undefined, undefined), {})) as { block?: string };
		assert.match(draft.block ?? "", /draft \d+ characters/);
	});
});

describe("approval summary parsing", () => {
	it("extracts key-value rows, shortens state digests, and separates warnings", () => {
		const parsed = parseApprovalSummary(
			"repo: EstebanForge/pi-roam-plugins\n\nbranch: feat/ui -> main\n\nstate at approval: staged 0123456789abcdef012345",
		);
		assert.deepEqual(parsed.rows, [
			{ label: "repo", value: "EstebanForge/pi-roam-plugins", mono: true },
			{ label: "branch", value: "feat/ui -> main", mono: true },
			{
				label: "state at approval",
				value: "staged 0123456789abcdef012345",
				shortValue: "staged 0123456789",
				mono: true,
			},
		]);
		assert.deepEqual(parsed.warnings, []);
		assert.deepEqual(parsed.codeBlocks, []);
	});

	it("splits pipe-delimited slack metadata and extracts permanent delete warnings", () => {
		const parsed = parseApprovalSummary("channel: C123  |  ts: 170000.12\n\nSlack deletes are permanent and cannot be undone.");
		assert.deepEqual(parsed.rows, [
			{ label: "channel", value: "C123", mono: false },
			{ label: "ts", value: "170000.12", mono: true },
		]);
		assert.deepEqual(parsed.warnings, ["Slack deletes are permanent and cannot be undone."]);
	});

	it("turns JSON payloads into scalar rows and nested code blocks", () => {
		const parsed = parseApprovalSummary(JSON.stringify({ issue_key: "WWID-1", notify: true, fields: { priority: "High" } }, null, 2));
		assert.deepEqual(parsed.rows, [
			{ label: "issue_key", value: "WWID-1", mono: false },
			{ label: "notify", value: "true", mono: false },
		]);
		assert.equal(parsed.codeBlocks.length, 1);
		assert.match(parsed.codeBlocks[0]!.content, /"priority": "High"/);
	});

	it("keeps Slack blocks payloads as a dedicated code block", () => {
		const parsed = parseApprovalSummary('to: #general\nblocks:\n[{"type":"section"}]');
		assert.deepEqual(parsed.rows, [{ label: "to", value: "#general", mono: false }]);
		assert.deepEqual(parsed.codeBlocks, [{ label: "Blocks", content: '[{"type":"section"}]' }]);
	});

	it("treats URLs with colons as values, not extra keys", () => {
		const parsed = parseApprovalSummary("url: https://example.com/path:123\nauthor: Ada");
		assert.deepEqual(parsed.rows, [
			{ label: "url", value: "https://example.com/path:123", mono: false },
			{ label: "author", value: "Ada", mono: false },
		]);
		assert.deepEqual(parsed.codeBlocks, []);
	});

	it("detects destructive tool names", () => {
		assert.equal(isDestructiveTool("slack_delete_message"), true);
		assert.equal(isDestructiveTool("jira_remove_issue_link"), true);
		assert.equal(isDestructiveTool("git_commit"), false);
		assert.equal(isDestructiveTool("asana_add_comment"), false);
	});
});

describe("approval result links", () => {
	it("reads a git tool's url line and keeps the success message", () => {
		const parsed = parseApprovalResult(
			"Opened PR main <- HEAD.\n  url: https://github.com/EstebanForge/pi-roam-plugins/pull/42",
		);
		assert.deepEqual(parsed, {
			message: "Opened PR main <- HEAD.",
			url: "https://github.com/EstebanForge/pi-roam-plugins/pull/42",
		});
	});

	it("reads an inline URL: line from an Asana comment result", () => {
		const parsed = parseApprovalResult(
			"Asana: comment added to task 1216 (story gid: 99, at 2026-12-28). URL: https://app.asana.com/0/1207/1216",
		);
		assert.deepEqual(parsed, {
			message: "Asana: comment added to task 1216 (story gid: 99, at 2026-12-28).",
			url: "https://app.asana.com/0/1207/1216",
		});
	});

	it("prefers structured details over the output text", () => {
		const parsed = parseApprovalResult("Slack: message sent.", {
			url: "https://acme.slack.com/archives/C123/p1700",
			message: "Message sent to #general",
		});
		assert.deepEqual(parsed, {
			message: "Message sent to #general",
			url: "https://acme.slack.com/archives/C123/p1700",
		});
	});

	it("keeps a message-only result and ignores non-http urls in details", () => {
		assert.deepEqual(parseApprovalResult("Slack: message deleted (permanent)."), {
			message: "Slack: message deleted (permanent).",
		});
		assert.deepEqual(parseApprovalResult("Done.", { url: "javascript:alert(1)" }), { message: "Done." });
	});
});

describe("approval plugin kit", () => {
	it("defines the plugin's approval request and its server and worker facets", () => {
		const testPlugin = plugin("test.approval");
		const request = defineApprovalRequest(testPlugin, {
			title: "Approve a test write",
			waiting: "Waiting for a person to approve the test write",
		});
		assert.equal(request.name, "test.approval.approval");
		assert.equal(typeof defineApprovalServerFacet(request), "object");
		const worker = defineApprovalWorkerFacet({
			plugin: testPlugin,
			section: "test",
			guidance: "guidance",
			tools: () => [],
			gate: () => hook(ToolTask, {}),
		});
		assert.equal(typeof worker, "object");
	});
});
