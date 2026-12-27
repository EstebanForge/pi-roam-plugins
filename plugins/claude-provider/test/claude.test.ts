import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { AcpConfigOption } from "../acp/client.ts";
import { resolveAdapter } from "../acp/adapter.ts";
import { contextWindowOf, modelIdOf, parseClaudeCatalog, toClaudeEffort } from "../acp/models.ts";
import { applySessionOptions } from "../acp/prompt-text.ts";

const configOptions: AcpConfigOption[] = [
	{ id: "mode", currentValue: "default", options: [{ value: "default" }] },
	{
		id: "model",
		currentValue: "sonnet",
		options: [
			{ value: "default" },
			{ value: "sonnet" },
			{ value: "claude-fable-5-1[1m]" },
			{ value: "opus[1m]" },
			{ value: "haiku" },
		],
	},
	{
		id: "effort",
		currentValue: "medium",
		options: [{ value: "default" }, { value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }, { value: "max" }],
	},
];

describe("Claude catalog", () => {
	it("reads the adapter's model and effort options", () => {
		const catalog = parseClaudeCatalog(configOptions);
		assert.deepEqual(
			catalog.models.map((model) => ({ id: model.id, configValue: model.configValue, contextWindow: model.contextWindow })),
			[
				{ id: "sonnet", configValue: "sonnet", contextWindow: 200_000 },
				{ id: "claude-fable-5-1", configValue: "claude-fable-5-1[1m]", contextWindow: 1_000_000 },
				{ id: "opus", configValue: "opus[1m]", contextWindow: 1_000_000 },
				{ id: "haiku", configValue: "haiku", contextWindow: 200_000 },
			],
		);
		assert.deepEqual(catalog.efforts, ["low", "medium", "high", "xhigh", "max"]);
		assert.equal(catalog.defaultEffort, "medium");
	});

	it("maps thinking levels to effort", () => {
		const efforts = ["low", "medium", "high", "xhigh", "max"] as const;
		assert.equal(toClaudeEffort("medium", efforts, "medium"), "medium");
		assert.equal(toClaudeEffort("max", efforts, "medium"), "max");
		assert.equal(toClaudeEffort("minimal", efforts, "medium"), "low");
		assert.equal(toClaudeEffort("off", efforts, "medium"), "medium");
		assert.equal(toClaudeEffort("high", [], undefined), undefined);
	});

	it("normalizes model ids and context windows", () => {
		assert.equal(modelIdOf("opus[1m]"), "opus");
		assert.equal(modelIdOf("sonnet"), "sonnet");
		assert.equal(contextWindowOf("opus[1m]"), 1_000_000);
		assert.equal(contextWindowOf("haiku"), 200_000);
	});

	it("resolves the adapter binary", () => {
		assert.deepEqual(resolveAdapter({ CLAUDE_AGENT_ACP_BIN: "/opt/claude-agent-acp" }), {
			command: "/opt/claude-agent-acp",
			args: [],
		});
		const fallback = resolveAdapter({ PATH: "/nonexistent" });
		assert.equal(fallback.command, "npx");
		assert.ok(fallback.args.includes("@agentclientprotocol/claude-agent-acp@0.120.1"));
	});
});

describe("applySessionOptions", () => {
	it("re-reads the config options after a model change and skips effort when the model has none", async () => {
		const modelOnly = configOptions.filter((option) => option.id !== "effort");
		const calls: Array<[string, string]> = [];
		const client = {
			async setConfigOption(_sessionId: string, configId: string, value: string) {
				calls.push([configId, value]);
				return configId === "model" && value === "haiku" ? modelOnly : undefined;
			},
		};
		await applySessionOptions(client, "s", configOptions, "haiku", { id: "effort", value: "low" });
		assert.deepEqual(calls, [["model", "haiku"]]);
		calls.length = 0;
		await applySessionOptions(client, "s", configOptions, "opus[1m]", { id: "effort", value: "high" });
		assert.deepEqual(calls, [
			["model", "opus[1m]"],
			["effort", "high"],
		]);
		calls.length = 0;
		// An adapter that answers with no option details must not make the effort look unsupported.
		await applySessionOptions({ setConfigOption: async () => [] }, "s", configOptions, "opus[1m]", {
			id: "effort",
			value: "high",
		});
	});
});

const FAKE_CLAUDE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude-acp.mjs");

describe("Claude bridged stream continuation", () => {
	const model = {
		id: "sonnet",
		name: "Sonnet",
		api: "claude-acp",
		provider: "claude",
		baseUrl: "",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 8_000,
	} as never;

	async function runStream(env: Record<string, string>, sessionId: string) {
		const { streamClaudeBridged } = await import("../acp/bridged-stream.ts");
		const context = { messages: [{ role: "user", content: "hello" }] } as never;
		const stream = streamClaudeBridged(model, context, {
			sessionId,
			env: { CLAUDE_AGENT_ACP_BIN: FAKE_CLAUDE, PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
		} as never);
		const events: unknown[] = [];
		for await (const event of stream) events.push(event);
		const { dropAllSessions } = await import("../acp/bridge.ts");
		dropAllSessions();
		return events as Array<{
			type: string;
			message?: {
				content: Array<{ type: string; text?: string; thinking?: string }>;
				usage: { input: number; output: number; totalTokens: number };
			};
			error?: { errorMessage?: string };
		}>;
	}

	function promptLog(): { path: string; read: () => string[] } {
		const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fake-claude-log-")), "prompts.log");
		return {
			path: file,
			read: () =>
				fs.existsSync(file)
					? fs
							.readFileSync(file, "utf8")
							.trim()
							.split("\n")
							.map((line) => JSON.parse(line) as string)
					: [],
		};
	}

	it("continues a prompt that ended with only thoughts and sums usage", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_CLAUDE_EMPTY_FIRST: "1", FAKE_CLAUDE_PROMPT_LOG: log.path }, "claude-cont-1");
		const done = events.find((event) => event.type === "done");
		assert.ok(done?.message, "expected a done event");
		assert.match(done.message.content.map((block) => block.text ?? "").join(""), /answer after nudge/);
		assert.equal(done.message.usage.input, 20);
		assert.equal(done.message.usage.output, 10);
		assert.equal(done.message.usage.totalTokens, 30);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /without a reply/);
		assert.doesNotMatch(prompts[1]!, /native tool/);
	});

	it("fails after two nudges when every prompt ends with only thoughts", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_CLAUDE_EMPTY_ALWAYS: "1", FAKE_CLAUDE_PROMPT_LOG: log.path }, "claude-cont-2");
		const error = events.find((event) => event.type === "error");
		assert.match(error?.error?.errorMessage ?? "", /without an answer/);
		assert.equal(log.read().length, 3);
	});

	it("refuses a native tool with the reject option and nudges after the empty turn", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_CLAUDE_EMPTY_AFTER_REFUSAL: "1", FAKE_CLAUDE_PROMPT_LOG: log.path }, "claude-cont-3");
		const done = events.find((event) => event.type === "done");
		const text = done?.message?.content.map((block) => block.text ?? block.thinking ?? "").join("") ?? "";
		assert.match(text, /continued with mcp/);
		assert.match(text, /permission=reject-once/);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /native tool/);
		assert.match(prompts[1]!, /Do not call native tools/);
	});

	it("picks the reject option for native tools and allows only the bridge", async () => {
		const { permissionOutcome } = await import("../acp/bridged-stream.ts");
		const options = [
			{ optionId: "allow-once", kind: "allow_once" },
			{ optionId: "reject-once", kind: "reject_once" },
		];
		assert.deepEqual(permissionOutcome({ toolCall: { name: "mcp__pi_roam__read" }, options }), {
			outcome: { outcome: "selected", optionId: "allow-once" },
		});
		assert.deepEqual(permissionOutcome({ toolCall: { name: "read_file" }, options }), {
			outcome: { outcome: "selected", optionId: "reject-once" },
		});
		assert.deepEqual(permissionOutcome({ toolCall: { name: "read_file" }, options: [{ optionId: "allow-once", kind: "allow_once" }] }), {
			outcome: { outcome: "cancelled" },
		});
	});
});
