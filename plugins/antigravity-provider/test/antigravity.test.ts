import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import { discoveredRow, withDiscoveredRow } from "@estebanforge/pi-roam-acp-core/provider-row";
import { agyAdapter, isBridgeTool, permissionOutcome } from "../acp/adapter.ts";
import { discoverAgyModels, getAgyStatus, resolveAgyBinaryWithReason } from "../acp/cli.ts";
import { modelFromDiscovery, parseAgyModels, toAgyEffort } from "../acp/models.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE_AGY = path.join(__dirname, "fake-agy.mjs");

describe("parseAgyModels and modelFromDiscovery", () => {
	it("collapses effort-capable families and drops hidden families", () => {
		const stdout = [
			"Fetching available models...",
			"gemini-helium-high\tGemini Helium (High)",
			"gemini-helium-low\tGemini Helium (Low)",
			"gemini-helium-xhigh\tGemini Helium (XHigh)",
			"claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)",
			"claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)",
			"gemini-pro-orchestrator\tOrchestrator (Carbon)",
			"gpt-oss-120b\tGPT OSS 120B",
		].join("\n");

		const models = parseAgyModels(stdout);
		assert.deepEqual(
			models.map((m) => ({ id: m.id, name: m.name, efforts: m.efforts, defaultEffort: m.defaultEffort })),
			[
				{ id: "gemini-helium", name: "Gemini Helium", efforts: ["low", "high", "xhigh"], defaultEffort: "xhigh" },
				{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", efforts: ["low", "high"], defaultEffort: "high" },
				{ id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)", efforts: [], defaultEffort: undefined },
			],
		);

		const model = modelFromDiscovery(models[0]!);
		assert.deepEqual(model.input, ["text", "image"]);
		assert.equal(discoveredRow(model), undefined);
		assert.deepEqual(discoveredRow(withDiscoveredRow(model, models[0]!)), models[0]);
	});
});

describe("toAgyEffort", () => {
	it("clamps unsupported thinking levels and honors defaultEffort", () => {
		assert.equal(toAgyEffort("medium", ["low", "high"], "high"), "high");
		assert.equal(toAgyEffort("minimal", ["medium", "high"], "medium"), "medium");
		assert.equal(toAgyEffort("max", ["low", "medium"], "medium"), "medium");
		assert.equal(toAgyEffort(undefined, ["low", "medium", "high"], "medium"), "medium");
		assert.equal(toAgyEffort(undefined, ["low", "high"]), undefined);
		assert.equal(toAgyEffort("high", []), undefined);
	});
});

describe("cli with fake-agy", () => {
	it("fails visibly when AGY_BIN is invalid instead of falling back to PATH", async () => {
		const relative = resolveAgyBinaryWithReason({ AGY_BIN: "relative/agy" });
		assert.equal(relative.command, undefined);
		assert.match(relative.error ?? "", /absolute path/);

		const status = await getAgyStatus({ AGY_BIN: "/nonexistent/agy-bin" });
		assert.equal(status.state, "unknown");
		assert.match(status.detail, /not an executable/);
	});

	it("detects ready status and discovers models", async () => {
		const status = await getAgyStatus({ AGY_BIN: FAKE_AGY });
		assert.equal(status.state, "ready");
		assert.equal(status.version, "1.6.2-fake");

		const disc = await discoverAgyModels(status.command, { AGY_BIN: FAKE_AGY });
		assert.equal(disc.state, "ready");
		assert.equal(disc.models.length, 3);
	});

	it("reports loggedOut when agy asks for sign-in", async () => {
		const status = await getAgyStatus({ AGY_BIN: FAKE_AGY, FAKE_AGY_FAIL_LOGGED_OUT: "1" });
		assert.equal(status.state, "loggedOut");
	});
});

describe("agy child env", () => {
	it("drops the SSH session variables so agy uses the keyring login", async () => {
		const { agyEnv } = await import("../acp/cli.ts");
		const previous = {
			connection: process.env.SSH_CONNECTION,
			client: process.env.SSH_CLIENT,
			tty: process.env.SSH_TTY,
		};
		process.env.SSH_CONNECTION = "1.2.3.4 1 5.6.7.8 22";
		process.env.SSH_CLIENT = "1.2.3.4 1 22";
		process.env.SSH_TTY = "/dev/pts/1";
		try {
			const env = agyEnv({ PATH: "/bin" });
			assert.equal(env.SSH_CONNECTION, undefined);
			assert.equal(env.SSH_CLIENT, undefined);
			assert.equal(env.SSH_TTY, undefined);
			assert.equal(env.PATH, "/bin");
		} finally {
			for (const [key, value] of [
				["SSH_CONNECTION", previous.connection],
				["SSH_CLIENT", previous.client],
				["SSH_TTY", previous.tty],
			] as const) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});
});

describe("Antigravity provider adapter", () => {
	it("allows the MCP bridge tool and rejects native tools without cancelling the turn", () => {
		const options = [
			{ optionId: "allow-once", kind: "allow_once" },
			{ optionId: "reject-once", kind: "reject_once" },
			{ optionId: "reject-always", kind: "reject_always" },
		];
		assert.equal(isBridgeTool("call_mcp_tool"), true);
		assert.equal(isBridgeTool("mcp__pi_roam__read"), true);
		assert.equal(isBridgeTool("read_file"), false);
		assert.deepEqual(permissionOutcome({ toolCall: { name: "call_mcp_tool" }, options }), {
			outcome: { outcome: "selected", optionId: "allow-once" },
		});
		assert.deepEqual(permissionOutcome({ toolCall: { name: "read_file" }, options }), {
			outcome: { outcome: "selected", optionId: "reject-once" },
		});
		assert.deepEqual(
			permissionOutcome({ toolCall: { name: "run_command" }, options: [{ optionId: "x", kind: "allow_once" }] }),
			{
				outcome: { outcome: "cancelled" },
			},
		);
	});

	it("spawns agy acp with the SSH variables dropped", () => {
		const previous = process.env.SSH_CONNECTION;
		process.env.SSH_CONNECTION = "1.2.3.4 1 5.6.7.8 22";
		try {
			const spec = agyAdapter.spawn({ AGY_BIN: FAKE_AGY, PATH: "/bin" });
			assert.equal(spec.command, FAKE_AGY);
			assert.deepEqual(spec.args, ["acp"]);
			assert.equal(spec.env.SSH_CONNECTION, undefined);
			assert.equal(spec.env.PATH, "/bin");
		} finally {
			if (previous === undefined) delete process.env.SSH_CONNECTION;
			else process.env.SSH_CONNECTION = previous;
		}
	});

	it("maps a model row and reasoning to its config options", () => {
		const models = parseAgyModels("gemini-helium-low\tGemini Helium (Low)\ngemini-helium-high\tGemini Helium (High)");
		const discovered = models[0];
		assert.deepEqual(agyAdapter.modelOption({ id: "gemini-helium" } as never, { discovered }), {
			id: "model",
			value: "gemini-helium",
		});
		assert.deepEqual(agyAdapter.effortOption({ reasoning: "low", discovered }), {
			id: "thought_level",
			value: "low",
		});
		assert.equal(agyAdapter.effortOption({ reasoning: "low" }), undefined);
	});

	it("detects the transient model-catalog error and picks the nudge wording", () => {
		assert.equal(agyAdapter.transient?.detect("plan model not specified: x"), true);
		assert.equal(agyAdapter.transient?.detect("failed to construct executor"), true);
		assert.equal(agyAdapter.transient?.detect("normal answer"), false);
		assert.match(agyAdapter.emptyAnswer.nudge(true), /native tool/);
		assert.match(agyAdapter.emptyAnswer.nudge(false), /without a reply/);
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
