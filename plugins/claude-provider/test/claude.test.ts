import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
		await applySessionOptions(client, "s", configOptions, "haiku", "low");
		assert.deepEqual(calls, [["model", "haiku"]]);
		calls.length = 0;
		await applySessionOptions(client, "s", configOptions, "opus[1m]", "high");
		assert.deepEqual(calls, [
			["model", "opus[1m]"],
			["effort", "high"],
		]);
	});
});
