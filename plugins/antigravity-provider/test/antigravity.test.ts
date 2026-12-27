import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { discoverAgyModels, getAgyStatus, resolveAgyBinaryWithReason } from "../acp/cli.ts";
import { AcpClient } from "../acp/client.ts";
import { mapUpdate } from "../acp/events.ts";
import { isKnownNoiseLine, stripGluedNoise } from "../acp/frame-guard.ts";
import { JsonRpcSession } from "../acp/jsonrpc.ts";
import { modelFromDiscovery, parseAgyModels, toAgyEffort } from "../acp/models.ts";
import { redactText } from "../acp/redact.ts";
import { applySessionOptions } from "../acp/prompt-text.ts";
import { synthesizeUsage } from "../acp/usage-estimate.ts";
import { rowOf, withRow } from "../own.ts";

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
		assert.deepEqual(model.input, ["text"]);
		assert.equal(rowOf(model), undefined);
		assert.deepEqual(rowOf(withRow(model, models[0]!)), models[0]);
	});
});

describe("toAgyEffort", () => {
	it("clamps unsupported thinking levels and honors defaultEffort", () => {
		assert.equal(toAgyEffort("medium", ["low", "high"]), "high");
		assert.equal(toAgyEffort("minimal", ["medium", "high"]), "medium");
		assert.equal(toAgyEffort("max", ["low", "medium"]), "medium");
		assert.equal(toAgyEffort(undefined, ["low", "medium", "high"], "medium"), "medium");
		assert.equal(toAgyEffort(undefined, ["low", "high"]), undefined);
		assert.equal(toAgyEffort("high", []), undefined);
	});
});

describe("frame-guard and redact", () => {
	it("drops known browser noise lines and repairs glued noise", () => {
		assert.equal(isKnownNoiseLine("Opening in existing browser session."), true);
		assert.equal(stripGluedNoise('Opening in existing browser session.{"jsonrpc":"2.0"}'), '{"jsonrpc":"2.0"}');
		assert.equal(stripGluedNoise('{"jsonrpc":"2.0"}'), null);
	});

	it("redacts API keys, OAuth tokens, PEM blocks, and auth headers", () => {
		const raw = [
			"Authorization: Bearer abc1234567890",
			"key=AIzaSy1234567890",
			"-----BEGIN PRIVATE KEY-----\nSECRET\n-----END PRIVATE KEY-----",
		].join("\n");
		const out = redactText(raw);
		assert.equal(out.includes("abc1234567890"), false);
		assert.equal(out.includes("AIzaSy1234567890"), false);
		assert.equal(out.includes("SECRET"), false);
		assert.equal(out.includes("<redacted>"), true);
		assert.equal(out.includes("<redacted-key>"), true);
	});
});

describe("JsonRpcSession and events", () => {
	it("handles chunked frames, skips malformed banners, and maps updates", async () => {
		const notes = [];
		const rpc = new JsonRpcSession({
			send: () => {},
			onNotification: (method, params) => notes.push({ method, params }),
		});
		rpc.feed("banner noise\n");
		rpc.feed('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1",');
		rpc.feed('"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hi"}}}}\n');
		assert.equal(rpc.parseErrors, 1);
		assert.equal(notes.length, 1);
		assert.deepEqual(mapUpdate(notes[0].params.update), { kind: "text", delta: "hi" });
	});

	it("synthesizes token estimates when ACP omits real usage", () => {
		const est = synthesizeUsage("hello world", "ok!", "hmm");
		assert.ok(est.inputTokens >= 2);
		assert.ok(est.outputTokens >= 2);
		assert.equal(est.totalTokens, est.inputTokens + est.outputTokens);
	});
});

describe("cli and AcpClient integration with fake-agy", () => {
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

	it("returns configOptions and sends object-shaped fs capabilities", async () => {
		const updates = [];
		const client = new AcpClient({
			binary: FAKE_AGY,
			cwd: process.cwd(),
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			assert.equal(session.sessionId, "fake-session-1");
			assert.equal(session.configOptions.length, 2);
			await client.setConfigOption(session.sessionId, "model", "gemini-helium");
			await client.setConfigOption(session.sessionId, "thought_level", "medium");
			await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			assert.deepEqual(updates[1], {
				kind: "text",
				delta: "model=gemini-helium effort=medium fs=obj mcp=0",
			});
		} finally {
			await client.close();
		}
	});

	it("streams thought/text, passes mcpServers hook, and fail-closes permissions", async () => {
		const updates = [];
		const denied = [];
		const client = new AcpClient({
			binary: FAKE_AGY,
			cwd: process.cwd(),
			env: { FAKE_AGY_ASK_PERMISSION: "1", FAKE_AGY_NOISE: "1" },
			mcpServers: () => [{ name: "bridge", type: "http", url: "http://127.0.0.1:9999/mcp", headers: [] }],
			onPermissionDenied: (d) => denied.push(d),
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});

		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await client.setConfigOption(session.sessionId, "model", "gemini-helium");
			await client.setConfigOption(session.sessionId, "thought_level", "medium");
			const result = await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			await client.closeSession(session.sessionId);

			assert.equal(denied.length, 1);
			assert.equal(result.stopReason, "end_turn");
			assert.deepEqual(result.usage, {
				inputTokens: 12,
				outputTokens: 8,
				reasoningTokens: undefined,
				cacheReadTokens: undefined,
				cacheWriteTokens: undefined,
				totalTokens: 20,
			});
			assert.deepEqual(updates[0], { kind: "thought", delta: "Thinking..." });
			assert.deepEqual(updates[1], {
				kind: "text",
				delta: "model=gemini-helium effort=medium perm=reject-once mcp=1",
			});
		} finally {
			await client.close();
		}
	});

	it("cancels permission request when no reject option is offered", async () => {
		const updates = [];
		const client = new AcpClient({
			binary: FAKE_AGY,
			cwd: process.cwd(),
			env: { FAKE_AGY_PERM_NO_REJECT: "1" },
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			assert.deepEqual(updates[1], {
				kind: "text",
				delta: "model= effort= perm=cancelled mcp=0",
			});
		} finally {
			await client.close();
		}
	});

	it("rejects cleanly when agy crashes mid-turn", async () => {
		const client = new AcpClient({
			binary: FAKE_AGY,
			cwd: process.cwd(),
			env: { FAKE_AGY_CRASH_MID_TURN: "1" },
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await assert.rejects(() => client.prompt(session.sessionId, [{ type: "text", text: "boom" }]), /exited/);
		} finally {
			await client.close();
		}
	});
});

describe("agy child env", () => {
	it("drops the SSH session variables so agy uses the keyring login", async () => {
		const { agyEnv } = await import("../acp/cli.ts");
		const previous = { connection: process.env.SSH_CONNECTION, client: process.env.SSH_CLIENT, tty: process.env.SSH_TTY };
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
			for (const [key, value] of [["SSH_CONNECTION", previous.connection], ["SSH_CLIENT", previous.client], ["SSH_TTY", previous.tty]] as const) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});
});

describe("lastUserText", () => {
	it("joins consecutive trailing user messages so an injected block never hides the prompt", async () => {
		const { lastUserText } = await import("../acp/prompt-text.ts");
		const context = {
			messages: [
				{ role: "user", content: "first" },
				{ role: "assistant", content: [{ type: "text", text: "answer" }] },
				{ role: "user", content: "Relevant long-term memory: ..." },
				{ role: "user", content: "Run it yourself: agent-browser install" },
			],
		} as never;
		assert.equal(lastUserText(context), "Relevant long-term memory: ...\n\nRun it yourself: agent-browser install");
	});
});

describe("empty answer continuation", () => {
	it("nudges with the native-tool correction only after a refused native tool", async () => {
		const { emptyAnswerNudge, isBridgePermission } = await import("../acp/bridged-stream.ts");
		assert.match(emptyAnswerNudge(true), /native tool/);
		assert.match(emptyAnswerNudge(false), /without a reply/);
		assert.notEqual(emptyAnswerNudge(true), emptyAnswerNudge(false));
		assert.equal(isBridgePermission({ toolCall: { name: "call_mcp_tool" } }), true);
		assert.equal(isBridgePermission({ toolCall: { name: "mcp__pi_roam__read" } }), true);
		assert.equal(isBridgePermission({ toolCall: { name: "read_file" } }), false);
		assert.equal(isBridgePermission(null), false);
	});
});

describe("permissionOutcome", () => {
	const options = [
		{ optionId: "allow-once", kind: "allow_once" },
		{ optionId: "reject-once", kind: "reject_once" },
		{ optionId: "reject-always", kind: "reject_always" },
	];
	it("allows the MCP bridge tool and rejects native tools without cancelling the turn", async () => {
		const { permissionOutcome } = await import("../acp/bridged-stream.ts");
		assert.deepEqual(permissionOutcome({ toolCall: { name: "call_mcp_tool" }, options }), { outcome: { outcome: "selected", optionId: "allow-once" } });
		assert.deepEqual(permissionOutcome({ toolCall: { name: "read_file" }, options }), { outcome: { outcome: "selected", optionId: "reject-once" } });
		assert.deepEqual(permissionOutcome({ toolCall: { name: "run_command" }, options: [{ optionId: "x", kind: "allow_once" }] }), { outcome: { outcome: "cancelled" } });
	});
});

describe("bridged stream continuation", () => {
	const model = {
		id: "gemini-helium",
		name: "Gemini Helium",
		api: "antigravity",
		provider: "antigravity",
		baseUrl: "",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 100_000,
		maxTokens: 1_000,
	} as never;

	async function runStream(env: Record<string, string>, sessionId: string) {
		const { streamAntigravityBridged } = await import("../acp/bridged-stream.ts");
		const context = { messages: [{ role: "user", content: "hello" }] } as never;
		const stream = streamAntigravityBridged(model, context, {
			sessionId,
			env: { AGY_BIN: FAKE_AGY, PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
		} as never);
		const events: unknown[] = [];
		for await (const event of stream) events.push(event);
		const { dropAllSessions } = await import("../acp/bridge.ts");
		dropAllSessions();
		return events as Array<{ type: string; message?: { content: Array<{ type: string; text?: string }>; usage: { input: number; output: number; totalTokens: number } }; error?: { errorMessage?: string; usage: { input: number; output: number; totalTokens: number } } }>;
	}

	function promptLog(): { path: string; read: () => string[] } {
		const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fake-agy-log-")), "prompts.log");
		return { path: file, read: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string) : []) };
	}

	it("continues a turn that ended with only thoughts and sums usage", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_AGY_EMPTY_FIRST: "1", FAKE_AGY_PROMPT_LOG: log.path }, "cont-1");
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

	it("fails after two nudges when every turn ends with only thoughts", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_AGY_EMPTY_ALWAYS: "1", FAKE_AGY_PROMPT_LOG: log.path }, "cont-2");
		const error = events.find((event) => event.type === "error");
		assert.match(error?.error?.errorMessage ?? "", /without an answer/);
		assert.equal(log.read().length, 3);
	});

	it("nudges with the native-tool correction after a refused native tool", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_AGY_EMPTY_AFTER_REFUSAL: "1", FAKE_AGY_PROMPT_LOG: log.path }, "cont-3");
		const done = events.find((event) => event.type === "done");
		assert.match(done?.message?.content.map((block) => block.text ?? "").join("") ?? "", /continued with mcp/);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /native tool/);
		assert.match(prompts[1]!, /Do not call native tools/);
	});

	it("reports the model catalog error instead of nudging when it persists", async () => {
		const log = promptLog();
		const events = await runStream({ FAKE_AGY_CATALOG_ALWAYS: "1", FAKE_AGY_PROMPT_LOG: log.path }, "cont-4");
		const error = events.find((event) => event.type === "error");
		assert.match(error?.error?.errorMessage ?? "", /plan model not specified/);
		const prompts = log.read();
		assert.equal(prompts.length, 3);
		for (const prompt of prompts) assert.doesNotMatch(prompt, /without a reply|native tool/);
	});
});

describe("applySessionOptions", () => {
	const options = [
		{ id: "model", currentValue: "gemini-helium", options: [{ value: "gemini-helium" }, { value: "gemini-lite" }] },
		{ id: "thought_level", currentValue: "medium", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] },
	];
	it("re-reads the config options after a model change and skips effort when the model has none", async () => {
		const modelOnly = options.filter((option) => option.id !== "thought_level");
		const calls: Array<[string, string]> = [];
		const client = {
			async setConfigOption(_sessionId: string, configId: string, value: string) {
				calls.push([configId, value]);
				return configId === "model" && value === "gemini-lite" ? modelOnly : undefined;
			},
		};
		await applySessionOptions(client, "s", options, "gemini-lite", { id: "thought_level", value: "low" });
		assert.deepEqual(calls, [["model", "gemini-lite"]]);
		calls.length = 0;
		await applySessionOptions(client, "s", options, "gemini-helium", { id: "thought_level", value: "high" });
		assert.deepEqual(calls, [
			["model", "gemini-helium"],
			["thought_level", "high"],
		]);
		// An adapter that answers with no option details must not make the effort look unsupported.
		const emptyCalls: Array<[string, string]> = [];
		await applySessionOptions(
			{ setConfigOption: async (_s, id, value) => (emptyCalls.push([id, value]), []) },
			"s",
			options,
			"gemini-helium",
			{ id: "thought_level", value: "high" },
		);
		assert.deepEqual(emptyCalls, [
			["model", "gemini-helium"],
			["thought_level", "high"],
		]);
	});
});
