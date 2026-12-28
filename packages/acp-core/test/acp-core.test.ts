import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type AcpAdapter,
	AcpClient,
	applyModelOptions,
	applySessionOptions,
	bridgePermissionOutcome,
	createAcpProvider,
	isKnownNoiseLine,
	JsonRpcSession,
	mapUpdate,
	redactText,
	stripGluedNoise,
	supportsChoice,
	synthesizeUsage,
} from "../index.ts";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-acp.mjs");

function fakeSpawn(extra: Record<string, string> = {}) {
	return { command: FAKE, args: [], env: { ...process.env, ...extra } as NodeJS.ProcessEnv };
}

const isBridge = (name: string) => name.startsWith("mcp__pi_roam__");

function testAdapter(overrides: Partial<AcpAdapter> = {}): AcpAdapter {
	return {
		name: "Test",
		spawn: (env) => fakeSpawn(env),
		toolsNote: "\n\nTools: use MCP.",
		isBridgeTool: isBridge,
		permissionOutcome: (params) => bridgePermissionOutcome(params, isBridge),
		modelOption: (model) => ({ id: "model", value: model.id }),
		effortOption: () => undefined,
		emptyAnswer: {
			maxRetries: 2,
			nudge: (refused) => (refused ? "native nudge" : "generic nudge"),
			errorText: "Test ended the turn without an answer.",
		},
		...overrides,
	};
}

const model = {
	id: "sonnet",
	name: "Sonnet",
	api: "acp-test",
	provider: "test",
	baseUrl: "",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 8_000,
} as never;

const toolsContext = {
	messages: [
		{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
		{ role: "user", content: "hello" },
	],
} as never;

const plainContext = { messages: [{ role: "user", content: "hello" }] } as never;

describe("frame-guard, redact, events and usage", () => {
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

	it("handles chunked frames, skips malformed banners, and maps updates", () => {
		const notes: Array<{ method: string; params: unknown }> = [];
		const rpc = new JsonRpcSession({
			send: () => {},
			onNotification: (method, params) => notes.push({ method, params }),
		});
		rpc.feed("banner noise\n");
		rpc.feed('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1",');
		rpc.feed('"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hi"}}}}\n');
		assert.equal(rpc.parseErrors, 1);
		assert.equal(notes.length, 1);
		assert.deepEqual(mapUpdate((notes[0]!.params as { update: unknown }).update), { kind: "text", delta: "hi" });
	});

	it("synthesizes token estimates when ACP omits real usage", () => {
		const est = synthesizeUsage("hello world", "ok!", "hmm");
		assert.ok(est.inputTokens >= 2);
		assert.ok(est.outputTokens >= 2);
		assert.equal(est.totalTokens, est.inputTokens + est.outputTokens);
	});
});

describe("AcpClient with the fake peer", () => {
	it("initializes, opens a session with _meta, sets options and prompts", async () => {
		const updates: unknown[] = [];
		const client = new AcpClient({
			spawn: fakeSpawn(),
			cwd: process.cwd(),
			clientInfo: { name: "test.client", version: "0.1.0" },
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd(), { claudeCode: { options: { tools: [] } } });
			assert.equal(session.sessionId, "fake-session-1");
			assert.equal(session.configOptions.length, 3);
			const updated = await client.setConfigOption(session.sessionId, "model", "haiku");
			assert.equal(updated?.some((option) => option.id === "effort"), false);
			const result = await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			assert.equal(result.stopReason, "end_turn");
			assert.deepEqual(updates[0], { kind: "text", delta: "ok model=haiku mcp=0 meta=yes" });
		} finally {
			await client.close();
		}
	});

	it("fail-closes a permission request and picks the reject option when offered", async () => {
		const updates: unknown[] = [];
		const denied: string[] = [];
		const client = new AcpClient({
			spawn: fakeSpawn({ FAKE_ACP_ASK_PERMISSION: "1", FAKE_ACP_NOISE: "1" }),
			cwd: process.cwd(),
			mcpServers: () => [{ name: "bridge", type: "http", url: "http://127.0.0.1:9999/mcp", headers: [] }],
			onPermissionDenied: (detail) => denied.push(detail),
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			assert.equal(denied.length, 1);
			assert.deepEqual(updates[0], { kind: "text", delta: "model= perm=reject-once mcp=1 meta=none" });
		} finally {
			await client.close();
		}
	});

	it("cancels a permission request when no reject option is offered", async () => {
		const updates: unknown[] = [];
		const client = new AcpClient({
			spawn: fakeSpawn({ FAKE_ACP_PERM_NO_REJECT: "1" }),
			cwd: process.cwd(),
			onUpdate: (_sid, update) => {
				if (update) updates.push(update);
			},
		});
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await client.prompt(session.sessionId, [{ type: "text", text: "ping" }]);
			assert.deepEqual(updates[0], { kind: "text", delta: "model= perm=cancelled mcp=0 meta=none" });
		} finally {
			await client.close();
		}
	});

	it("rejects cleanly when the peer crashes mid-turn", async () => {
		const client = new AcpClient({ spawn: fakeSpawn({ FAKE_ACP_CRASH_MID_TURN: "1" }), cwd: process.cwd() });
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await assert.rejects(() => client.prompt(session.sessionId, [{ type: "text", text: "boom" }]), /exited/);
		} finally {
			await client.close();
		}
	});
});

describe("applyModelOptions", () => {
	it("re-reads the options after the model change and skips effort when the model has none", async () => {
		const calls: Array<[string, string]> = [];
		const options = [
			{ id: "model", currentValue: "sonnet", options: [{ value: "sonnet" }, { value: "haiku" }] },
			{ id: "effort", currentValue: "medium", options: [{ value: "low" }] },
		];
		const client = {
			async setConfigOption(_sessionId: string, id: string, value: string) {
				calls.push([id, value]);
				return id === "model" && value === "haiku" ? options.filter((option) => option.id !== "effort") : undefined;
			},
		} as unknown as AcpClient;
		const adapter = testAdapter({ effortOption: () => ({ id: "effort", value: "low" }) });
		await applyModelOptions(adapter, client, "s", options, model, {});
		assert.deepEqual(calls, [
			["model", "sonnet"],
			["effort", "low"],
		]);
		calls.length = 0;
		await applyModelOptions(adapter, client, "s", options, { ...(model as object), id: "haiku" } as never, {});
		assert.deepEqual(calls, [["model", "haiku"]]);
	});

	it("keeps the previous options when the agent returns an empty list", async () => {
		const calls: Array<[string, string]> = [];
		const options = [
			{ id: "model", currentValue: "sonnet", options: [{ value: "sonnet" }, { value: "opus" }] },
			{ id: "effort", currentValue: "medium", options: [{ value: "low" }, { value: "high" }] },
		];
		await applySessionOptions({ setConfigOption: async (_s, id, value) => (calls.push([id, value]), []) }, "s", options, "opus", {
			id: "effort",
			value: "high",
		});
		assert.deepEqual(calls, [
			["model", "opus"],
			["effort", "high"],
		]);
		assert.equal(supportsChoice([], "model", "anything"), true);
	});
});

describe("bridged stream over the ACP core", () => {
	function promptLog(): { path: string; read: () => string[] } {
		const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-log-")), "prompts.log");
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

	async function runStream(adapter: AcpAdapter, env: Record<string, string>, sessionId: string, context = toolsContext) {
		const provider = createAcpProvider(adapter);
		const stream = provider.stream(model, context, {
			sessionId,
			env: { PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
		});
		const events: unknown[] = [];
		for await (const event of stream) events.push(event);
		const { dropAllSessions } = await import("../bridge.ts");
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

	it("continues a prompt that ended with only thoughts and sums usage", async () => {
		const log = promptLog();
		const events = await runStream(testAdapter(), { FAKE_ACP_EMPTY_FIRST: "1", FAKE_ACP_PROMPT_LOG: log.path }, "core-empty-1");
		const done = events.find((event) => event.type === "done");
		assert.ok(done?.message, "expected a done event");
		assert.match(done.message.content.map((block) => block.text ?? "").join(""), /answer after nudge/);
		assert.equal(done.message.usage.input, 20);
		assert.equal(done.message.usage.output, 10);
		assert.equal(done.message.usage.totalTokens, 30);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /generic nudge/);
	});

	it("fails after two nudges when every prompt ends with only thoughts", async () => {
		const log = promptLog();
		const events = await runStream(testAdapter(), { FAKE_ACP_EMPTY_ALWAYS: "1", FAKE_ACP_PROMPT_LOG: log.path }, "core-empty-2");
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Test ended the turn without an answer.");
		assert.equal(log.read().length, 3);
	});

	it("refuses a native tool with the reject option and nudges after the empty turn", async () => {
		const log = promptLog();
		const events = await runStream(testAdapter(), { FAKE_ACP_EMPTY_AFTER_REFUSAL: "1", FAKE_ACP_PROMPT_LOG: log.path }, "core-empty-3");
		const done = events.find((event) => event.type === "done");
		const text = done?.message?.content.map((block) => block.text ?? block.thinking ?? "").join("") ?? "";
		assert.match(text, /continued with mcp/);
		assert.match(text, /permission=reject-once/);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /native nudge/);
	});

	it("nudges after a native permission refusal that cancels the turn (Codex-style, no tool name)", async () => {
		const log = promptLog();
		const events = await runStream(testAdapter(), { FAKE_ACP_CANCEL_AFTER_REFUSAL: "1", FAKE_ACP_PROMPT_LOG: log.path }, "core-empty-4");
		const done = events.find((event) => event.type === "done");
		assert.ok(done?.message, "expected a done event");
		assert.match(done.message.content.map((block) => block.text ?? "").join(""), /continued with mcp/);
		const prompts = log.read();
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /native nudge/);
	});

	it("retries a transient startup error on a fresh session", async () => {
		const log = promptLog();
		const adapter = testAdapter({
			transient: { detect: (text) => text.includes("plan model not specified"), maxRetries: 2, pauseMs: 1, errorText: "Test could not load its catalog." },
		});
		const countFile = path.join(path.dirname(log.path), "count");
		const events = await runStream(
			adapter,
			{ FAKE_ACP_TRANSIENT_FIRST: "1", FAKE_ACP_PROMPT_LOG: log.path, FAKE_ACP_COUNT_FILE: countFile },
			"core-transient-1",
		);
		const done = events.find((event) => event.type === "done");
		assert.match(done?.message?.content.map((block) => block.text ?? "").join("") ?? "", /answer after transient/);
		assert.equal(log.read().length, 2);
	});

	it("reports a transient startup error that persists instead of nudging", async () => {
		const log = promptLog();
		const adapter = testAdapter({
			transient: { detect: (text) => text.includes("plan model not specified"), maxRetries: 2, pauseMs: 1, errorText: "Test could not load its catalog." },
		});
		const countFile = path.join(path.dirname(log.path), "count");
		const events = await runStream(
			adapter,
			{ FAKE_ACP_TRANSIENT_ALWAYS: "1", FAKE_ACP_PROMPT_LOG: log.path, FAKE_ACP_COUNT_FILE: countFile },
			"core-transient-2",
		);
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Test could not load its catalog.");
		const prompts = log.read();
		assert.equal(prompts.length, 3);
		for (const prompt of prompts) assert.doesNotMatch(prompt, /nudge/);
	});

	it("uses the text-only path when no tools are declared", async () => {
		const events = await runStream(testAdapter(), {}, "core-text-1", plainContext);
		const done = events.find((event) => event.type === "done");
		assert.match(done?.message?.content.map((block) => block.text ?? "").join("") ?? "", /ok model=sonnet mcp=0 meta=none/);
	});
});

describe("bridged stream over a live session", () => {
	function logFile(prefix: string): string {
		return path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), "log");
	}

	it("reapplies a changed model on the live session without reopening it", async () => {
		const configLog = logFile("acp-core-config-");
		const sessionLog = logFile("acp-core-session-");
		const env = { FAKE_ACP_CONFIG_LOG: configLog, FAKE_ACP_SESSION_LOG: sessionLog };
		const provider = createAcpProvider(testAdapter());
		const first = provider.stream(model, toolsContext, { sessionId: "core-live-1", env, cwd: os.tmpdir() });
		for await (const _event of first) {
			// drain
		}
		const second = provider.stream({ ...(model as object), id: "haiku" } as never, toolsContext, {
			sessionId: "core-live-1",
			env,
			cwd: os.tmpdir(),
		});
		for await (const _event of second) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const configs = fs.readFileSync(configLog, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { configId: string; value: string });
		assert.equal(configs.some((entry) => entry.configId === "model" && entry.value === "haiku"), true);
		assert.equal(fs.readFileSync(sessionLog, "utf8").trim().split("\n").length, 1);
	});

	it("reopens the session when the transcript was rewound or compacted", async () => {
		const sessionLog = logFile("acp-core-session-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: "hello one", timestamp: 1000 },
			],
		} as never;
		const secondContext = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: "hello two", timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, firstContext, { sessionId: "core-live-2", env, cwd: os.tmpdir() })) {
			// drain
		}
		for await (const _event of provider.stream(model, secondContext, { sessionId: "core-live-2", env, cwd: os.tmpdir() })) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		assert.equal(fs.readFileSync(sessionLog, "utf8").trim().split("\n").length, 2);
	});

	it("reopens the session with the full transcript after another provider answered in between", async () => {
		const sessionLog = logFile("acp-core-session-");
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = { role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] };
		const firstContext = {
			messages: [system, { role: "user", content: "hello one", timestamp: 1000 }],
		} as never;
		const switchedContext = {
			messages: [
				system,
				{ role: "user", content: "hello one", timestamp: 1000 },
				{
					role: "assistant",
					content: [{ type: "text", text: "answer from another model" }],
					api: "other-api",
					provider: "other",
					model: "other-model",
					timestamp: 1500,
				},
				{ role: "user", content: "hello two", timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, firstContext, { sessionId: "core-live-3", env, cwd: os.tmpdir() })) {
			// drain
		}
		for await (const _event of provider.stream(model, switchedContext, { sessionId: "core-live-3", env, cwd: os.tmpdir() })) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		assert.equal(fs.readFileSync(sessionLog, "utf8").trim().split("\n").length, 2);
		const prompts = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /hello one/);
		assert.match(prompts[1]!, /answer from another model/);
		assert.match(prompts[1]!, /hello two/);
	});

	it("reopens a parked session when another provider answered while its call was parked", async () => {
		const sessionLog = logFile("acp-core-session-");
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog, FAKE_ACP_TOOL_CALL: "1" };
		const provider = createAcpProvider(testAdapter());
		const system = { role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] };
		const firstContext = {
			messages: [system, { role: "user", content: "hello one", timestamp: 1000 }],
		} as never;
		const parked: Array<{ type: string; message?: { content: Array<{ type: string; id?: string }> } }> = [];
		for await (const event of provider.stream(model, firstContext, { sessionId: "core-live-5", env, cwd: os.tmpdir() })) {
			parked.push(event as never);
		}
		const done = parked.find((event) => event.type === "done");
		const toolCall = done?.message?.content.find((block) => block.type === "toolCall");
		assert.ok(toolCall?.id, "expected a parked toolCall");
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "hello one", timestamp: 1000 },
				{
					role: "assistant",
					content: [{ type: "toolCall", id: toolCall.id, name: "read", arguments: { path: "x" } }],
					api: "acp-test",
					provider: "test",
					model: "sonnet",
					timestamp: 1100,
				},
				{
					role: "toolResult",
					toolCallId: toolCall.id,
					toolName: "read",
					content: [{ type: "text", text: "the file" }],
					isError: false,
					timestamp: 1200,
				},
				{
					role: "assistant",
					content: [{ type: "text", text: "answer from another model" }],
					api: "other-api",
					provider: "other",
					model: "other-model",
					timestamp: 1500,
				},
				{
					role: "toolResult",
					toolCallId: "other-1",
					toolName: "read",
					content: [{ type: "text", text: "foreign file" }],
					isError: false,
					timestamp: 1600,
				},
			],
		} as never;
		for await (const _event of provider.stream(model, secondContext, { sessionId: "core-live-5", env, cwd: os.tmpdir() })) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		assert.equal(fs.readFileSync(sessionLog, "utf8").trim().split("\n").length, 2);
		const prompts = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /answer from another model/);
		assert.match(prompts[1]!, /the file/);
	});

	it("keeps the live session when the turn in between was its own", async () => {
		const sessionLog = logFile("acp-core-session-");
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = { role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] };
		const firstContext = {
			messages: [system, { role: "user", content: "hello one", timestamp: 1000 }],
		} as never;
		const nextContext = {
			messages: [
				system,
				{ role: "user", content: "hello one", timestamp: 1000 },
				{
					role: "assistant",
					content: [{ type: "text", text: "my own answer" }],
					api: "acp-test",
					provider: "test",
					model: "sonnet",
					timestamp: 1500,
				},
				{ role: "user", content: "hello two", timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, firstContext, { sessionId: "core-live-4", env, cwd: os.tmpdir() })) {
			// drain
		}
		for await (const _event of provider.stream(model, nextContext, { sessionId: "core-live-4", env, cwd: os.tmpdir() })) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		assert.equal(fs.readFileSync(sessionLog, "utf8").trim().split("\n").length, 1);
		const prompts = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /hello two/);
		assert.doesNotMatch(prompts[1]!, /hello one/);
	});
});
