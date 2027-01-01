import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import type { AcpConfigOption } from "@estebanforge/pi-roam-acp-core/client";
import { claudeAdapter, permissionOutcome, rateLimitMessage, resolveAdapter } from "../acp/adapter.ts";
import { contextWindowOf, modelFromDiscovery, modelIdOf, parseClaudeCatalog, toClaudeEffort } from "../acp/models.ts";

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
		options: [
			{ value: "default" },
			{ value: "low" },
			{ value: "medium" },
			{ value: "high" },
			{ value: "xhigh" },
			{ value: "max" },
		],
	},
];

describe("Claude catalog", () => {
	it("reads the adapter's model and effort options", () => {
		const catalog = parseClaudeCatalog(configOptions);
		assert.deepEqual(
			catalog.models.map((model) => ({
				id: model.id,
				configValue: model.configValue,
				contextWindow: model.contextWindow,
			})),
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
		assert.deepEqual(modelFromDiscovery(parseClaudeCatalog(configOptions).models[0]!).input, ["text", "image"]);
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

describe("Claude provider adapter", () => {
	it("allows only the bridge tool and picks the reject option for native tools", () => {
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
		assert.deepEqual(
			permissionOutcome({
				toolCall: { name: "read_file" },
				options: [{ optionId: "allow-once", kind: "allow_once" }],
			}),
			{
				outcome: { outcome: "cancelled" },
			},
		);
	});

	it("disables built-in tools and settings in session/new", () => {
		assert.deepEqual(claudeAdapter.newSessionMeta?.(), {
			claudeCode: { options: { tools: [], settingSources: [], permissionMode: "default" } },
		});
	});

	it("maps a model row and reasoning to its config options", () => {
		const discovered = parseClaudeCatalog(configOptions).models[2];
		assert.deepEqual(claudeAdapter.modelOption({ id: "opus" } as never, { discovered }), {
			id: "model",
			value: "opus[1m]",
		});
		assert.deepEqual(claudeAdapter.effortOption({ reasoning: "high", discovered }), { id: "effort", value: "high" });
		assert.equal(claudeAdapter.effortOption({}), undefined);
	});

	it("spawns the configured binary with the environment merged", () => {
		const spec = claudeAdapter.spawn({ CLAUDE_AGENT_ACP_BIN: "/opt/claude-agent-acp", PATH: "/bin" });
		assert.equal(spec.command, "/opt/claude-agent-acp");
		assert.deepEqual(spec.args, []);
		assert.equal(spec.env.PATH, "/bin");
	});
});

describe("reached limits", () => {
	const now = new Date(2026, 11, 25, 14, 0).getTime();
	const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

	it("says which Claude plan limit is reached and when it ends", () => {
		assert.equal(
			rateLimitMessage({ rateLimitType: "five_hour", resetsAt: at(2.5) }, now),
			"Your Claude plan's 5-hour limit is reached. It ends 4:30 PM (in 3 h). Another model goes on until then.",
		);
		assert.equal(
			rateLimitMessage({ rateLimitType: "seven_day", resetsAt: at(72) }, now),
			"Your Claude plan's weekly limit is reached. It ends Monday, December 28, 2:00 PM. Another model goes on until then.",
		);
		assert.equal(
			rateLimitMessage({ rateLimitType: "seven_day_opus", resetsAt: at(0.5) }, now),
			"Your Claude plan's weekly Opus limit is reached. It ends 2:30 PM (in 30 min). Another model goes on until then.",
		);
		assert.equal(
			rateLimitMessage({}, now),
			"Your Claude plan's limit is reached. Another model goes on until it ends.",
		);
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
