import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AcpConfigOption } from "@estebanforge/pi-roam-acp-core/client";
import { codexAdapter, permissionOutcome, resolveAdapter } from "../acp/adapter.ts";
import { modelFromDiscovery, parseCodexCatalog, toCodexEffort } from "../acp/models.ts";

const configOptions: AcpConfigOption[] = [
	{
		id: "model",
		currentValue: "gpt-6-luna",
		options: [
			{ value: "gpt-6-luna", name: "6 Luna", description: "Fast and affordable model for easier tasks." },
			{ value: "gpt-5.6-luna", name: "5.6 Luna", description: "Legacy fast model for simpler tasks." },
		],
	},
	{
		id: "reasoning_effort",
		currentValue: "low",
		options: [
			{ value: "low", name: "Low" },
			{ value: "medium", name: "Medium" },
			{ value: "high", name: "High" },
			{ value: "xhigh", name: "Xhigh" },
			{ value: "max", name: "Max" },
		],
	},
	{ id: "mode", currentValue: "read-only", options: [{ value: "read-only" }] },
];

describe("Codex catalog", () => {
	it("reads the adapter's model and reasoning-effort options", () => {
		const catalog = parseCodexCatalog(configOptions);
		assert.deepEqual(
			catalog.models.map((model) => ({ id: model.id, name: model.name, configValue: model.configValue })),
			[
				{ id: "gpt-6-luna", name: "6 Luna", configValue: "gpt-6-luna" },
				{ id: "gpt-5.6-luna", name: "5.6 Luna", configValue: "gpt-5.6-luna" },
			],
		);
		assert.deepEqual(catalog.efforts, ["low", "medium", "high", "xhigh", "max"]);
		assert.equal(catalog.defaultEffort, "low");
	});

	it("maps thinking levels to reasoning effort and clamps to what the model offers", () => {
		const efforts = ["low", "medium", "high", "xhigh", "max"] as const;
		assert.equal(toCodexEffort("low", efforts, "low"), "low");
		assert.equal(toCodexEffort("medium", efforts, "low"), "medium");
		assert.equal(toCodexEffort("high", efforts, "low"), "high");
		assert.equal(toCodexEffort("xhigh", efforts, "low"), "xhigh");
		assert.equal(toCodexEffort("max", efforts, "low"), "max");
		assert.equal(toCodexEffort("off", efforts, "low"), "low");
		assert.equal(toCodexEffort("high", [], undefined), undefined);
		assert.equal(toCodexEffort("max", ["low", "medium", "high"], "medium"), "high");
	});

	it("builds a model from a discovered row", () => {
		const row = parseCodexCatalog(configOptions).models[0]!;
		const model = modelFromDiscovery(row);
		assert.equal(model.id, "gpt-6-luna");
		assert.equal(model.provider, "codex");
		assert.equal(model.reasoning, true);
		assert.equal(model.contextWindow, 272_000);
	});

	it("resolves the adapter binary", () => {
		assert.deepEqual(resolveAdapter({ CODEX_ACP_BIN: "/opt/codex-acp" }), { command: "/opt/codex-acp", args: [] });
		const fallback = resolveAdapter({ PATH: "/nonexistent" });
		assert.equal(fallback.command, "npx");
		assert.ok(fallback.args.includes("@agentclientprotocol/codex-acp@2.18.0"));
	});
});

describe("Codex provider adapter", () => {
	it("allows MCP tool approvals and rejects native tool permissions", () => {
		const options = [
			{ optionId: "allow_once", kind: "allow_once" },
			{ optionId: "allow_session", kind: "allow_always" },
			{ optionId: "cancel", kind: "reject_once" },
		];
		assert.deepEqual(permissionOutcome({ _meta: { is_mcp_tool_approval: true }, options }), {
			outcome: { outcome: "selected", optionId: "allow_once" },
		});
		assert.deepEqual(permissionOutcome({ toolCall: { kind: "execute" }, options }), {
			outcome: { outcome: "selected", optionId: "cancel" },
		});
		assert.deepEqual(permissionOutcome({ toolCall: { kind: "execute" }, options: [{ optionId: "allow_once", kind: "allow_once" }] }), {
			outcome: { outcome: "cancelled" },
		});
	});

	it("maps a model row and reasoning to its config options", () => {
		const discovered = parseCodexCatalog(configOptions).models[0]!;
		assert.deepEqual(codexAdapter.modelOption({ id: "gpt-6-luna" } as never, { discovered }), { id: "model", value: "gpt-6-luna" });
		assert.deepEqual(codexAdapter.effortOption({ reasoning: "high", discovered }), { id: "reasoning_effort", value: "high" });
		assert.equal(codexAdapter.effortOption({}), undefined);
	});

	it("spawns the configured binary read-only by default", () => {
		const spec = codexAdapter.spawn({ CODEX_ACP_BIN: "/opt/codex-acp", PATH: "/bin" });
		assert.equal(spec.command, "/opt/codex-acp");
		assert.deepEqual(spec.args, []);
		assert.equal(spec.env.PATH, "/bin");
		assert.equal(spec.env.INITIAL_AGENT_MODE, "read-only");
		const custom = codexAdapter.spawn({ CODEX_ACP_BIN: "/opt/codex-acp", INITIAL_AGENT_MODE: "workspace-write" });
		assert.equal(custom.env.INITIAL_AGENT_MODE, "workspace-write");
	});
});
