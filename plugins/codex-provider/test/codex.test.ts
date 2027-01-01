import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import type { AcpConfigOption } from "@estebanforge/pi-roam-acp-core/client";
import { codexAdapter, permissionOutcome, prepareCodexHome, resolveAdapter } from "../acp/adapter.ts";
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
		assert.deepEqual(model.input, ["text", "image"]);
		// Pi Roam hides xhigh/max unless the map lists them; unsupported levels are null.
		assert.equal(model.thinkingLevelMap?.xhigh, "xhigh");
		assert.equal(model.thinkingLevelMap?.max, "max");
		assert.equal(model.thinkingLevelMap?.minimal, null);
		assert.equal(model.thinkingLevelMap?.off, null);
	});

	it("resolves the adapter binary", () => {
		assert.deepEqual(resolveAdapter({ CODEX_ACP_BIN: "/opt/codex-acp" }), { command: "/opt/codex-acp", args: [] });
		const fallback = resolveAdapter({ PATH: "/nonexistent" });
		assert.equal(fallback.command, "npx");
		assert.ok(fallback.args.includes("@agentclientprotocol/codex-acp@2.18.0"));
	});
});

describe("Codex provider adapter", () => {
	it("allows MCP tool approvals once and rejects native tool permissions", () => {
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
		assert.deepEqual(
			permissionOutcome({
				toolCall: { kind: "execute" },
				options: [{ optionId: "allow_once", kind: "allow_once" }],
			}),
			{
				outcome: { outcome: "cancelled" },
			},
		);
		// A persistent allow is never picked, even for an MCP approval.
		assert.deepEqual(
			permissionOutcome({
				_meta: { is_mcp_tool_approval: true },
				options: [{ optionId: "allow_session", kind: "allow_always" }],
			}),
			{
				outcome: { outcome: "cancelled" },
			},
		);
	});

	it("maps a model row and reasoning to its config options", () => {
		const discovered = parseCodexCatalog(configOptions).models[0]!;
		assert.deepEqual(codexAdapter.modelOption({ id: "gpt-6-luna" } as never, { discovered }), {
			id: "model",
			value: "gpt-6-luna",
		});
		assert.deepEqual(codexAdapter.effortOption({ reasoning: "high", discovered }), {
			id: "reasoning_effort",
			value: "high",
		});
		assert.equal(codexAdapter.effortOption({}), undefined);
	});

	it("spawns the configured binary in an isolated home, read-only, with the native tools disabled", () => {
		const cache = fs.mkdtempSync(path.join(os.tmpdir(), "codex-test-cache-"));
		const spec = codexAdapter.spawn({ CODEX_ACP_BIN: "/opt/codex-acp", PATH: "/bin", XDG_CACHE_HOME: cache });
		assert.equal(spec.command, "/opt/codex-acp");
		assert.deepEqual(spec.args, []);
		assert.equal(spec.env.PATH, "/bin");
		assert.equal(spec.env.INITIAL_AGENT_MODE, "read-only");
		assert.equal(spec.env.CODEX_HOME, path.join(cache, "pi-roam", "codex-provider", "home"));
		const config = JSON.parse(String(spec.env.CODEX_CONFIG));
		assert.equal(config.web_search, "disabled");
		assert.equal(config.features.shell_tool, false);
		assert.equal(config.features.unified_exec, false);
		// A mode inherited from the environment cannot fail open into workspace-write or full access.
		const custom = codexAdapter.spawn({
			CODEX_ACP_BIN: "/opt/codex-acp",
			XDG_CACHE_HOME: cache,
			INITIAL_AGENT_MODE: "agent-full-access",
			CODEX_CONFIG: JSON.stringify({ features: { apps: true, multi_agent: true } }),
		});
		assert.equal(custom.env.INITIAL_AGENT_MODE, "read-only");
		const merged = JSON.parse(String(custom.env.CODEX_CONFIG));
		assert.equal(merged.features.shell_tool, false);
		assert.equal(merged.features.apps, false);
		assert.equal(merged.features.multi_agent, true);
	});

	it("links the user's Codex login into the isolated home and carries a refreshed token back", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-test-home-"));
		const realHome = path.join(root, "real");
		const cache = path.join(root, "cache");
		fs.mkdirSync(realHome, { recursive: true });
		const realAuth = path.join(realHome, "auth.json");
		fs.writeFileSync(realAuth, '{"tokens":"old"}');
		const home = prepareCodexHome({ CODEX_HOME: realHome, XDG_CACHE_HOME: cache });
		const isolatedAuth = path.join(home, "auth.json");
		assert.equal(fs.lstatSync(isolatedAuth).isSymbolicLink(), true);
		assert.equal(fs.readlinkSync(isolatedAuth), realAuth);
		// Simulate Codex replacing the symlink with a refreshed auth file.
		fs.rmSync(isolatedAuth);
		fs.writeFileSync(isolatedAuth, '{"tokens":"new"}');
		const later = new Date(Date.now() + 5_000);
		fs.utimesSync(isolatedAuth, later, later);
		prepareCodexHome({ CODEX_HOME: realHome, XDG_CACHE_HOME: cache });
		assert.equal(fs.readFileSync(realAuth, "utf8"), '{"tokens":"new"}');
		assert.equal(fs.lstatSync(isolatedAuth).isSymbolicLink(), true);
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
