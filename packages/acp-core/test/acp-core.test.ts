import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { participant, sessionOf, BACKGROUND_CONTEXT as testContext } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AcpAdapter,
	AcpClient,
	AcpQuotaError,
	applyModelOptions,
	applySessionOptions,
	bridgePermissionOutcome,
	buildPromptText,
	CURRENT_TOOL_RESULT_CAP_BYTES,
	clipPromptText,
	createAcpProvider,
	HISTORY_MESSAGE_CAP_BYTES,
	isKnownNoiseLine,
	JsonRpcSession,
	mapUpdate,
	PROMPT_BUDGET_BYTES,
	quotaMessage,
	redactText,
	stripGluedNoise,
	supportsChoice,
	synthesizeUsage,
	TOOL_RESULT_CAP_BYTES,
} from "../index.ts";
import { ownersAlone } from "../owner.ts";
import { matchListed, withListedCost } from "../provider-server.ts";
import { forgetSaved, pruneSaved, readSaved, sessionCwd, sessionKey, writeSaved } from "../session-store.ts";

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
			assert.equal(
				updated?.some((option) => option.id === "effort"),
				false,
			);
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
		await applySessionOptions(
			{
				setConfigOption: async (_s, id, value) => {
					calls.push([id, value]);
					return [];
				},
			},
			"s",
			options,
			"opus",
			{
				id: "effort",
				value: "high",
			},
		);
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

	async function runStream(
		adapter: AcpAdapter,
		env: Record<string, string>,
		sessionId: string,
		context = toolsContext,
		stateDir?: string,
	) {
		const provider = createAcpProvider(adapter);
		const stream = provider.stream(model, context, {
			sessionId,
			env: { PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
			...(stateDir === undefined ? {} : { stateDir }),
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
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_EMPTY_FIRST: "1", FAKE_ACP_PROMPT_LOG: log.path },
			"core-empty-1",
		);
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
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_EMPTY_ALWAYS: "1", FAKE_ACP_PROMPT_LOG: log.path },
			"core-empty-2",
		);
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Test ended the turn without an answer.");
		assert.equal(log.read().length, 3);
	});

	it("refuses a native tool with the reject option and nudges after the empty turn", async () => {
		const log = promptLog();
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_EMPTY_AFTER_REFUSAL: "1", FAKE_ACP_PROMPT_LOG: log.path },
			"core-empty-3",
		);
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
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_CANCEL_AFTER_REFUSAL: "1", FAKE_ACP_PROMPT_LOG: log.path },
			"core-empty-4",
		);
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
			transient: {
				detect: (text) => text.includes("plan model not specified"),
				maxRetries: 2,
				pauseMs: 1,
				errorText: "Test could not load its catalog.",
			},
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
			transient: {
				detect: (text) => text.includes("plan model not specified"),
				maxRetries: 2,
				pauseMs: 1,
				errorText: "Test could not load its catalog.",
			},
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
		assert.match(
			done?.message?.content.map((block) => block.text ?? "").join("") ?? "",
			/ok model=sonnet mcp=0 meta=none/,
		);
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
		const configs = fs
			.readFileSync(configLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as { configId: string; value: string });
		assert.equal(
			configs.some((entry) => entry.configId === "model" && entry.value === "haiku"),
			true,
		);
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
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-2",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-live-2",
			env,
			cwd: os.tmpdir(),
		})) {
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
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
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
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-3",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		for await (const _event of provider.stream(model, switchedContext, {
			sessionId: "core-live-3",
			env,
			cwd: os.tmpdir(),
		})) {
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
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = {
			messages: [system, { role: "user", content: "hello one", timestamp: 1000 }],
		} as never;
		const parked: Array<{ type: string; message?: { content: Array<{ type: string; id?: string }> } }> = [];
		for await (const event of provider.stream(model, firstContext, {
			sessionId: "core-live-5",
			env,
			cwd: os.tmpdir(),
		})) {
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
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-live-5",
			env,
			cwd: os.tmpdir(),
		})) {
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
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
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
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-4",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		for await (const _event of provider.stream(model, nextContext, {
			sessionId: "core-live-4",
			env,
			cwd: os.tmpdir(),
		})) {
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

describe("buildPromptText", () => {
	const system = { role: "system", content: "sys", timestamp: 0 };
	const bytes = (text: string) => Buffer.byteLength(text, "utf8");

	it("keeps a small transcript unchanged", () => {
		const text = buildPromptText({
			messages: [
				system,
				{ role: "user", content: "hello one" },
				{ role: "assistant", content: [{ type: "text", text: "hi" }] },
				{ role: "user", content: "hello two" },
			],
		} as never);
		assert.equal(text, "System:\nsys\n\nUser:\nhello one\n\nAssistant:\nhi\n\nUser:\nhello two");
	});

	it("drops the oldest history first and always ends with the current user message", () => {
		const messages: unknown[] = [system];
		for (let i = 0; i < 100; i++) {
			messages.push({ role: "user", content: `old user ${i} ${"x".repeat(2000)}` });
			messages.push({ role: "assistant", content: [{ type: "text", text: `old answer ${i} ${"y".repeat(2000)}` }] });
		}
		messages.push({ role: "user", content: "Relevant long-term memory from agentmemory: recall block" });
		messages.push({ role: "user", content: "Now analyze this NEW issue #4" });
		const text = buildPromptText({ messages } as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES, `prompt too long: ${bytes(text)} bytes`);
		assert.match(text, /\[Earlier conversation omitted/);
		assert.match(text, /old answer 99/);
		assert.doesNotMatch(text, /old user 0 /);
		assert.ok(text.endsWith("User:\nNow analyze this NEW issue #4"));
		assert.match(text, /recall block\n\nUser:\nNow analyze this NEW issue #4$/);
	});

	it("keeps the whole prompt including reserved bytes within the budget", () => {
		const messages: unknown[] = [system];
		for (let i = 0; i < 100; i++) {
			messages.push({ role: "user", content: `old user ${i} ${"x".repeat(3000)}` });
			messages.push({ role: "assistant", content: [{ type: "text", text: `old answer ${i} ${"y".repeat(3000)}` }] });
		}
		messages.push({ role: "user", content: "current" });
		const reserveBytes = 500;
		const text = buildPromptText({ messages } as never, { reserveBytes });
		assert.ok(
			bytes(text) + reserveBytes <= PROMPT_BUDGET_BYTES,
			`${bytes(text) + reserveBytes} > ${PROMPT_BUDGET_BYTES}`,
		);
	});

	it("counts non-ASCII text in UTF-8 bytes, not UTF-16 code units", () => {
		const messages: unknown[] = [system];
		for (let i = 0; i < 60; i++) {
			messages.push({ role: "user", content: `old ${i} ${"é".repeat(3000)}` });
			messages.push({ role: "assistant", content: [{ type: "text", text: `réponse ${i} ${"é".repeat(3000)}` }] });
		}
		messages.push({ role: "user", content: "terminé" });
		const text = buildPromptText({ messages } as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES, `prompt too long: ${bytes(text)} bytes`);
		assert.ok(text.endsWith("User:\nterminé"));
		assert.equal(text.includes("\uFFFD"), false);
	});

	it("caps historical tool results but never the current user message", () => {
		const huge = `HEAD-${"z".repeat(TOOL_RESULT_CAP_BYTES * 2)}-TAIL`;
		const text = buildPromptText({
			messages: [
				system,
				{ role: "user", content: "run it" },
				{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }] },
				{
					role: "toolResult",
					toolCallId: "c1",
					toolName: "bash",
					content: [{ type: "text", text: huge }],
					isError: false,
				},
				{ role: "user", content: "next step" },
			],
		} as never);
		assert.match(text, /HEAD-/);
		assert.match(text, /-TAIL/);
		assert.match(text, /\[truncated\]/);
		assert.ok(text.includes(huge) === false);
		const tailText = buildPromptText({
			messages: [
				system,
				{ role: "user", content: "start" },
				{
					role: "toolResult",
					toolCallId: "c2",
					toolName: "bash",
					content: [{ type: "text", text: huge }],
					isError: false,
				},
			],
		} as never);
		assert.match(tailText, /HEAD-/);
		assert.match(tailText, /-TAIL/);
	});

	it("pins the last user message when the transcript ends in a tool result", () => {
		const messages: unknown[] = [system];
		for (let i = 0; i < 80; i++) {
			messages.push({ role: "user", content: `old user ${i} ${"x".repeat(2500)}` });
			messages.push({ role: "assistant", content: [{ type: "text", text: `old answer ${i} ${"y".repeat(2500)}` }] });
		}
		messages.push({ role: "user", content: "the request I must not lose" });
		messages.push({ role: "assistant", content: [{ type: "toolCall", id: "c9", name: "bash", arguments: {} }] });
		messages.push({
			role: "toolResult",
			toolCallId: "c9",
			toolName: "bash",
			content: [{ type: "text", text: "latest output" }],
			isError: false,
		});
		const text = buildPromptText({ messages } as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES);
		assert.match(text, /the request I must not lose/);
		assert.ok(text.endsWith("Tool Result (bash):\nlatest output"));
	});

	it("clips an oversized current message from the middle, keeping its tail instructions", () => {
		const hugePrompt = `START-${"p".repeat(PROMPT_BUDGET_BYTES * 2)}-FINAL INSTRUCTIONS`;
		const text = buildPromptText({
			messages: [system, { role: "user", content: hugePrompt }],
		} as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES, `prompt too long: ${bytes(text)} bytes`);
		assert.match(text, /START-/);
		assert.ok(text.endsWith("-FINAL INSTRUCTIONS"));
	});

	it("caps historical assistant messages", () => {
		const longAnswer = `ANSWER-${"a".repeat(HISTORY_MESSAGE_CAP_BYTES * 2)}-END`;
		const text = buildPromptText({
			messages: [
				system,
				{ role: "user", content: "first" },
				{ role: "assistant", content: [{ type: "text", text: longAnswer }] },
				{ role: "user", content: "second" },
			],
		} as never);
		assert.match(text, /ANSWER-/);
		assert.match(text, /\[truncated\]/);
		assert.ok(text.includes(longAnswer) === false);
	});

	it("keeps the newest current-run tool results when there are more than fit", () => {
		const messages: unknown[] = [system];
		messages.push({ role: "user", content: "current request" });
		for (let i = 0; i < 30; i++) {
			messages.push({
				role: "assistant",
				content: [{ type: "toolCall", id: `c${i}`, name: "bash", arguments: {} }],
			});
			messages.push({
				role: "toolResult",
				toolCallId: `c${i}`,
				toolName: "bash",
				content: [{ type: "text", text: `RESULT-${i}-${"r".repeat(CURRENT_TOOL_RESULT_CAP_BYTES - 32)}` }],
				isError: false,
			});
		}
		const text = buildPromptText({ messages } as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES, `prompt too long: ${bytes(text)} bytes`);
		assert.match(text, /RESULT-29-/);
		assert.doesNotMatch(text, /RESULT-0-/);
		assert.match(text, /\[Earlier tool results omitted/);
	});

	it("keeps the whole current request even when the tool tail fills the budget", () => {
		const request = `CURRENT REQUEST ${"q".repeat(45_000)} END-REQUEST`;
		const messages: unknown[] = [system];
		messages.push({ role: "user", content: request });
		for (let i = 0; i < 30; i++) {
			messages.push({
				role: "assistant",
				content: [{ type: "toolCall", id: `c${i}`, name: "bash", arguments: {} }],
			});
			messages.push({
				role: "toolResult",
				toolCallId: `c${i}`,
				toolName: "bash",
				content: [{ type: "text", text: `RESULT-${i}-${"r".repeat(CURRENT_TOOL_RESULT_CAP_BYTES)}` }],
				isError: false,
			});
		}
		const text = buildPromptText({ messages } as never);
		assert.ok(bytes(text) <= PROMPT_BUDGET_BYTES, `prompt too long: ${bytes(text)} bytes`);
		assert.ok(text.includes(request), "the whole current request must survive");
		assert.match(text, /RESULT-29-/);
		assert.match(text, /\[Earlier tool results omitted/);
	});

	it("clips a live-session prompt to the budget", () => {
		const huge = `HEAD-${"q".repeat(PROMPT_BUDGET_BYTES * 2)}-TAIL`;
		const clipped = clipPromptText(huge, { reserveBytes: 100 });
		assert.ok(bytes(clipped) + 100 <= PROMPT_BUDGET_BYTES);
		assert.match(clipped, /^HEAD-/);
		assert.match(clipped, /-TAIL$/);
	});
});

describe("fresh-session prompt budget", () => {
	it("keeps the full fresh prompt plus the tools note under the adapter byte budget", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-budget-"));
		const promptLog = path.join(dir, "prompts");
		const env = { FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const messages: unknown[] = [system];
		for (let i = 0; i < 80; i++) {
			messages.push({ role: "user", content: `old user ${i} ${"x".repeat(3000)}`, timestamp: i * 3 + 1 });
			messages.push({
				role: "assistant",
				content: [{ type: "text", text: `old answer ${i} ${"y".repeat(3000)}` }],
				timestamp: i * 3 + 2,
			});
		}
		messages.push({ role: "user", content: "the current request", timestamp: 9999 });
		for await (const _event of provider.stream(model, { messages } as never, {
			sessionId: "core-budget-1",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const prompts = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		const prompt = prompts[0]!;
		assert.ok(
			Buffer.byteLength(prompt, "utf8") <= PROMPT_BUDGET_BYTES,
			`prompt is ${Buffer.byteLength(prompt, "utf8")} bytes`,
		);
		assert.match(prompt, /the current request/);
		assert.ok(prompt.endsWith("\n\nTools: use MCP."));
	});
});

describe("prompt budget wiring and live-session continuity", () => {
	function logFile(prefix: string): string {
		return path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), "log");
	}

	it("passes the adapter promptBudgetBytes to the fresh-session builder", async () => {
		const promptLog = logFile("acp-core-adapter-budget-");
		const env = { FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter({ promptBudgetBytes: 20_000 }));
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const messages: unknown[] = [system];
		for (let i = 0; i < 40; i++) {
			messages.push({ role: "user", content: `old ${i} ${"x".repeat(3000)}`, timestamp: i * 2 + 1 });
			messages.push({
				role: "assistant",
				content: [{ type: "text", text: `answer ${i} ${"y".repeat(3000)}` }],
				timestamp: i * 2 + 2,
			});
		}
		messages.push({ role: "user", content: "latest request", timestamp: 9999 });
		for await (const _event of provider.stream(model, { messages } as never, {
			sessionId: "core-adapter-budget",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const prompt = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string)[0]!;
		assert.ok(Buffer.byteLength(prompt, "utf8") <= 20_000, `prompt is ${Buffer.byteLength(prompt, "utf8")} bytes`);
		assert.match(prompt, /latest request/);
	});

	it("keeps the live session when a transient recall block shifts message indexes", async () => {
		const sessionLog = logFile("acp-core-session-");
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = {
			messages: [
				system,
				{ role: "user", content: "recall one", timestamp: 900 },
				{ role: "user", content: "hello one", timestamp: 1000 },
			],
		} as never;
		const secondContext = {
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
				{ role: "user", content: "recall two", timestamp: 1900 },
				{ role: "user", content: "hello two", timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-recall",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-live-recall",
			env,
			cwd: os.tmpdir(),
		})) {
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
		assert.match(prompts[1]!, /recall two/);
		assert.match(prompts[1]!, /hello two/);
		assert.doesNotMatch(prompts[1]!, /hello one/);
	});

	it("sends every user message since the last one, not just the trailing ones", async () => {
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = { messages: [system, { role: "user", content: "hello one", timestamp: 1000 }] } as never;
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-since",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		// A failed turn's message sits between the last answer and the new one; it must reach the session too.
		const failed = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			stopReason: "error",
			content: [],
			timestamp: 1500,
		};
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "hello one", timestamp: 1000 },
				{
					role: "assistant",
					api: "acp-test",
					provider: "test",
					model: "sonnet",
					content: [{ type: "text", text: "ok" }],
					timestamp: 1200,
				},
				{ role: "user", content: "failed message", timestamp: 1400 },
				failed,
				{ role: "user", content: "hello two", timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-live-since",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const prompts = fs
			.readFileSync(promptLog, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /failed message/);
		assert.match(prompts[1]!, /hello two/);
		assert.doesNotMatch(prompts[1]!, /hello one/);
	});

	it("clips an oversized live-session turn to the budget and keeps its tail", async () => {
		const sessionLog = logFile("acp-core-session-");
		const promptLog = logFile("acp-core-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = { messages: [system, { role: "user", content: "hello one", timestamp: 1000 }] } as never;
		const huge = `HEAD-${"h".repeat(PROMPT_BUDGET_BYTES * 2)}-TAIL-INSTRUCTIONS`;
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "hello one", timestamp: 1000 },
				{
					role: "assistant",
					content: [{ type: "text", text: "ok" }],
					api: "acp-test",
					provider: "test",
					model: "sonnet",
					timestamp: 1500,
				},
				{ role: "user", content: huge, timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-live-huge",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-live-huge",
			env,
			cwd: os.tmpdir(),
		})) {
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
		const second = prompts[1]!;
		assert.ok(
			Buffer.byteLength(second, "utf8") <= PROMPT_BUDGET_BYTES,
			`prompt is ${Buffer.byteLength(second, "utf8")} bytes`,
		);
		assert.match(second, /-TAIL-INSTRUCTIONS/);
	});
});

describe("quota, limits and list prices", () => {
	it("turns a reached limit into a readable error, with its window and reset time", async () => {
		const client = new AcpClient({ spawn: fakeSpawn({ FAKE_ACP_QUOTA: "1" }), cwd: process.cwd() });
		try {
			await client.initialize();
			const session = await client.newSession(process.cwd());
			await assert.rejects(
				() => client.prompt(session.sessionId, [{ type: "text", text: "ping" }]),
				(error: unknown) =>
					error instanceof AcpQuotaError &&
					error.info.rateLimitType === "five_hour" &&
					error.info.resetsAt === "2026-12-25T17:30:00.000Z",
			);
		} finally {
			await client.close();
		}
	});

	it("says when a plan's limit ends, with the provider's words or the core's own", async () => {
		const error = new AcpQuotaError({
			rateLimitType: "five_hour",
			resetsAt: "2026-12-25T17:30:00.000Z",
			message: "Quota exceeded",
		});
		assert.equal(quotaMessage({ name: "Test" }, error), "Test limit reached. It resets at 2026-12-25T17:30:00.000Z.");
		assert.equal(
			quotaMessage({ name: "Test", rateLimitText: (info) => `plan ${info.rateLimitType} done` }, error),
			"plan five_hour done",
		);
		assert.equal(quotaMessage({ name: "Test" }, new Error("other")), undefined);
	});

	it("reports a reached limit in the bridged stream, and retries nothing", async () => {
		const adapter = testAdapter({ rateLimitText: () => "Your plan's 5-hour limit is reached." });
		const provider = createAcpProvider(adapter);
		const events: Array<{ type: string; error?: { errorMessage?: string } }> = [];
		for await (const event of provider.stream(model, toolsContext, {
			sessionId: "core-quota-1",
			env: { PATH: process.env.PATH ?? "", FAKE_ACP_QUOTA: "1" },
			cwd: os.tmpdir(),
		}))
			events.push(event as never);
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Your plan's 5-hour limit is reached.");
	});

	it("matches discovered models to pi.dev's list by id or by name, and applies its prices", () => {
		const listed = [
			{
				id: "claude-opus-5-6",
				name: "Claude Opus 5.6",
				cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
			},
			{
				id: "claude-sonnet-5-6",
				name: "Claude Sonnet 5.6",
				cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
			},
		];
		const alias = { ...(model as object), id: "opus", name: "Opus 5.6" } as never;
		assert.equal(matchListed(alias, listed)?.id, "claude-opus-5-6");
		assert.deepEqual(withListedCost(alias, listed).cost, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
		const exact = { ...(model as object), id: "claude-sonnet-5-6", name: "Sonnet 5.6" } as never;
		assert.equal(withListedCost(exact, listed).cost.input, 2);
		const unknown = { ...(model as object), id: "opus", name: "Opus 9.0" } as never;
		assert.deepEqual(withListedCost(unknown, listed).cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	});
});

describe("session resume across restarts", () => {
	const system = { role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] };

	function logFile(prefix: string): string {
		return path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), "log");
	}

	function lines(file: string): string[] {
		return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
	}

	async function turn(
		provider: ReturnType<typeof createAcpProvider>,
		context: unknown,
		sessionId: string,
		env: Record<string, string>,
		stateDir: string,
	) {
		const events: Array<{
			type: string;
			message?: { timestamp: number; content: Array<{ type: string; text?: string }> };
		}> = [];
		for await (const event of provider.stream(model, context as never, {
			sessionId,
			env: { PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
			stateDir,
		}))
			events.push(event as never);
		return events;
	}

	it("remembers a finished session and resumes it after a restart with only the new message", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const sessionLog = logFile("acp-core-resume-session-");
		const promptLog = logFile("acp-core-resume-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = { messages: [system, { role: "user", content: "first message", timestamp: 1000 }] };
		const first = await turn(provider, firstContext, "core-resume-1", env, stateDir);
		const done = first.find((event) => event.type === "done");
		assert.ok(done?.message);
		const saved = readSaved(stateDir, sessionKey("Test", "core-resume-1"));
		assert.equal(saved?.acpSessionId, "fake-session-1");
		assert.equal(saved?.messageCount, 3);
		assert.equal(saved?.lastTimestamp, done.message.timestamp);
		// The worker restarts: its in-memory sessions are gone, the record on disk stays.
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const assistant = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp: done.message.timestamp,
		};
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "first message", timestamp: 1000 },
				assistant,
				{ role: "user", content: "second message", timestamp: 6000 },
			],
		};
		await turn(provider, secondContext, "core-resume-1", env, stateDir);
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "resume"]);
		const prompts = lines(promptLog).map((line) => JSON.parse(line) as string);
		assert.equal(prompts.length, 2);
		assert.match(prompts[1]!, /^second message/);
		assert.doesNotMatch(prompts[1]!, /first message/);
	});

	it("keeps the record when the worker closes to restart, and resumes from it", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const sessionLog = logFile("acp-core-close-session-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = { messages: [system, { role: "user", content: "first message", timestamp: 1000 }] };
		const first = await turn(provider, firstContext, "core-resume-close", env, stateDir);
		const done = first.find((event) => event.type === "done");
		// What a worker closing to restart runs: its provider sessions are cleaned up.
		const worker = (await import("@earendil-works/pi-roam/v1/worker")) as unknown as {
			cleanupSessionResources(sessionId: string): void;
		};
		worker.cleanupSessionResources("core-resume-close");
		assert.equal(readSaved(stateDir, sessionKey("Test", "core-resume-close"))?.acpSessionId, "fake-session-1");
		const assistant = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp: done?.message?.timestamp ?? 0,
		};
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "first message", timestamp: 1000 },
				assistant,
				{ role: "user", content: "second message", timestamp: 6000 },
			],
		};
		await turn(provider, secondContext, "core-resume-close", env, stateDir);
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "resume"]);
	});

	it("does not resume after a compaction that shortened the transcript", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const sessionLog = logFile("acp-core-compact-session-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = { messages: [system, { role: "user", content: "first message", timestamp: 1000 }] };
		const first = await turn(provider, firstContext, "core-resume-compact", env, stateDir);
		const done = first.find((event) => event.type === "done");
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		// Compaction kept the last answer and dropped everything before it.
		const assistant = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp: done?.message?.timestamp ?? 0,
		};
		const compacted = {
			messages: [system, assistant, { role: "user", content: "second message", timestamp: 6000 }],
		};
		await turn(provider, compacted, "core-resume-compact", env, stateDir);
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "new"]);
	});

	it("begins anew with the whole transcript when the saved session can't be resumed", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const sessionLog = logFile("acp-core-fail-session-");
		const promptLog = logFile("acp-core-fail-prompts-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog, FAKE_ACP_PROMPT_LOG: promptLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = { messages: [system, { role: "user", content: "first message", timestamp: 1000 }] };
		const first = await turn(provider, firstContext, "core-resume-2", env, stateDir);
		const done = first.find((event) => event.type === "done");
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const assistant = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp: done?.message?.timestamp ?? 0,
		};
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "first message", timestamp: 1000 },
				assistant,
				{ role: "user", content: "second message", timestamp: 6000 },
			],
		};
		await turn(provider, secondContext, "core-resume-2", { ...env, FAKE_ACP_RESUME_FAIL: "1" }, stateDir);
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "resume", "new"]);
		const prompts = lines(promptLog).map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /first message/);
		assert.match(prompts[1]!, /second message/);
	});

	it("does not resume a session when another provider answered since, or the transcript changed", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const sessionLog = logFile("acp-core-diverge-session-");
		const env = { FAKE_ACP_SESSION_LOG: sessionLog };
		const provider = createAcpProvider(testAdapter());
		const firstContext = { messages: [system, { role: "user", content: "first message", timestamp: 1000 }] };
		const first = await turn(provider, firstContext, "core-resume-3", env, stateDir);
		const done = first.find((event) => event.type === "done");
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const own = {
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp: done?.message?.timestamp ?? 0,
		};
		const foreign = {
			role: "assistant",
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet-5-6",
			content: [{ type: "text", text: "another model" }],
			timestamp: (done?.message?.timestamp ?? 0) + 1000,
		};
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: "first message", timestamp: 1000 },
				own,
				{ role: "user", content: "another question", timestamp: 2000 },
				foreign,
				{ role: "user", content: "second message", timestamp: 6000 },
			],
		};
		await turn(provider, secondContext, "core-resume-3", env, stateDir);
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "new"]);
	});

	it("keeps records in the state directory and forgets old ones with their folders", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		const key = sessionKey("Test", "core-store-1");
		const cwd = sessionCwd(stateDir, key);
		assert.equal(fs.existsSync(cwd), true);
		await writeSaved(stateDir, key, {
			acpSessionId: "saved-1",
			cwd,
			messageCount: 4,
			lastTimestamp: 1234,
			updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
		});
		assert.equal(readSaved(stateDir, key)?.acpSessionId, "saved-1");
		await pruneSaved(stateDir);
		assert.equal(readSaved(stateDir, key), undefined);
		assert.equal(fs.existsSync(cwd), false);
		await writeSaved(stateDir, key, {
			acpSessionId: "saved-2",
			cwd,
			messageCount: 1,
			lastTimestamp: 1,
			updatedAt: Date.now(),
		});
		await forgetSaved(stateDir, key);
		assert.equal(readSaved(stateDir, key), undefined);
	});
});

describe("owner-only sessions", () => {
	it("allows a personal sign-in only where nobody but an owner can write", async (t) => {
		const server: TestServer = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, testContext);
		t.after(() => server.close(testContext));
		const ann = await machineOwner(server, testContext);
		const workspace = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace: pi, by: ann, script: ["Done."] }, testContext);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const by = { kind: "person", person: ann.person } as const;
			const input = { folder: "/tmp", model } as never;
			const project = await makeWorkspace(things, Project, { workspace: pi, name: "Shop", input, by }, ctx);
			const session = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: project.workspace, name: "Cart", input: {}, by },
				ctx,
			);
			return session.workspace;
		}, testContext);
		const session = sessionOf(workspace);
		const alone = () => server.host.root((ctx) => ownersAlone(session, ctx), testContext);
		assert.equal(await alone(), true, "only the owner is here");
		await person(server, { name: "Ben", in: [workspace], role: participant }, testContext);
		assert.equal(await alone(), false, "a guest can write in the session");
	});
});
