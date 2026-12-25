import assert from "node:assert/strict";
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
