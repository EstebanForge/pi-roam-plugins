import assert from "node:assert/strict";
import crypto from "node:crypto";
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
	foldUserText,
	parseCompactionPrompt,
	splitByBudget,
	windowPromptBudgetBytes,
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

	it("sends image blocks only when the peer advertised image prompts", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" } as const;
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-images-"));
		const run = async (env: Record<string, string>) => {
			const client = new AcpClient({ spawn: fakeSpawn(env), cwd: process.cwd() });
			try {
				await client.initialize();
				const session = await client.newSession(process.cwd());
				await client.prompt(session.sessionId, [{ type: "text", text: "look" }, image]);
				return client.acceptsImages;
			} finally {
				await client.close();
			}
		};
		const readImages = (file: string) =>
			fs
				.readFileSync(file, "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as unknown[]);
		const withCap = path.join(dir, "with");
		const withoutCap = path.join(dir, "without");
		assert.equal(await run({ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_IMAGE_LOG: withCap }), true);
		assert.equal(await run({ FAKE_ACP_IMAGE_LOG: withoutCap }), false);
		assert.deepEqual(readImages(withCap), [[image]]);
		assert.deepEqual(readImages(withoutCap), [[]]);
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

	it("reports usage_update.used as the context size on the final answer", async () => {
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_USAGE_USED: "4321", FAKE_ACP_RESULT_USAGE: "1" },
			"core-usage-1",
		);
		const done = events.find((event) => event.type === "done");
		assert.equal(done?.message?.usage.input, 10);
		assert.equal(done?.message?.usage.output, 5);
		assert.equal(done?.message?.usage.totalTokens, 4321);
	});

	it("reports usage_update.used as the context size on a parked tool turn", async () => {
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_TOOL_CALL: "1", FAKE_ACP_USAGE_USED: "54321" },
			"core-usage-2",
		);
		const done = events.find((event) => event.type === "done");
		assert.equal(done?.message?.usage.totalTokens, 54321);
	});

	it("sends the current input's images beside the prompt, not in the text", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const promptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-prompt-")), "log");
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-image-")), "log");
		const context = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: [{ type: "text", text: "what is this?" }, image], timestamp: 1000 },
			],
		} as never;
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_PROMPT_LOG: promptFile, FAKE_ACP_IMAGE_LOG: imageFile },
			"core-image-1",
			context,
		);
		assert.ok(events.find((event) => event.type === "done")?.message);
		const prompts = fs
			.readFileSync(promptFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.equal(prompts.length, 1);
		assert.match(prompts[0]!, /what is this\?/);
		assert.match(prompts[0]!, /\[image\]/);
		assert.doesNotMatch(prompts[0]!, /QUJD/);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[image]]);
	});

	it("sends only the new turn's images on a live session", async () => {
		const first = { type: "image", data: "QUFB", mimeType: "image/png" };
		const second = { type: "image", data: "QkJC", mimeType: "image/jpeg" };
		const promptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-live-prompt-")), "log");
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-live-image-")), "log");
		const env = { FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_PROMPT_LOG: promptFile, FAKE_ACP_IMAGE_LOG: imageFile };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = {
			messages: [system, { role: "user", content: [{ type: "text", text: "one" }, first], timestamp: 1000 }],
		} as never;
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-image-live",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const secondContext = {
			messages: [
				system,
				{ role: "user", content: [{ type: "text", text: "one" }, first], timestamp: 1000 },
				{
					role: "assistant",
					api: "acp-test",
					provider: "test",
					model: "sonnet",
					content: [{ type: "text", text: "ok" }],
					timestamp: 1200,
				},
				{ role: "user", content: [{ type: "text", text: "two" }, second], timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-image-live",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[first], [second]]);
		const prompts = fs
			.readFileSync(promptFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /^two/);
		assert.doesNotMatch(prompts[1]!, /one/);
	});

	it("sends an image-only user message as its own turn instead of resending an old prompt", async () => {
		const image = { type: "image", data: "Q0ND", mimeType: "image/png" };
		const promptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-only-prompt-")), "log");
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-only-image-")), "log");
		const env = { FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_PROMPT_LOG: promptFile, FAKE_ACP_IMAGE_LOG: imageFile };
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const firstContext = {
			messages: [system, { role: "user", content: "hello one", timestamp: 1000 }],
		} as never;
		for await (const _event of provider.stream(model, firstContext, {
			sessionId: "core-image-only",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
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
				{ role: "user", content: [image], timestamp: 2000 },
			],
		} as never;
		for await (const _event of provider.stream(model, secondContext, {
			sessionId: "core-image-only",
			env,
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const prompts = fs
			.readFileSync(promptFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[1]!, /^\[image\]/);
		assert.doesNotMatch(prompts[1]!, /hello one/);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[], [image]]);
	});

	it("drops image blocks when the peer did not advertise image prompts", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const promptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-nocap-prompt-")), "log");
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-nocap-image-")), "log");
		const context = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: [{ type: "text", text: "what is this?" }, image], timestamp: 1000 },
			],
		} as never;
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_PROMPT_LOG: promptFile, FAKE_ACP_IMAGE_LOG: imageFile },
			"core-image-nocap",
			context,
		);
		assert.ok(events.find((event) => event.type === "done")?.message);
		const prompts = fs
			.readFileSync(promptFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[0]!, /\[image\]/);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[]]);
	});

	it("sends images from an injected user block before the input, in order", async () => {
		const recall = { type: "image", data: "UkVDQUxM", mimeType: "image/png" };
		const input = { type: "image", data: "SU5QVVQ=", mimeType: "image/jpeg" };
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-order-image-")), "log");
		const context = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: [recall], timestamp: 900 },
				{ role: "user", content: [{ type: "text", text: "what is this?" }, input], timestamp: 1000 },
			],
		} as never;
		await runStream(
			testAdapter(),
			{ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_IMAGE_LOG: imageFile },
			"core-image-order",
			context,
		);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[recall, input]]);
	});

	it("does not resend images with an empty-answer nudge", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-nudge-image-")), "log");
		const context = {
			messages: [
				{ role: "system", content: "sys", toolsAdded: [{ name: "read", description: "", parameters: {} }] },
				{ role: "user", content: [{ type: "text", text: "what is this?" }, image], timestamp: 1000 },
			],
		} as never;
		const events = await runStream(
			testAdapter(),
			{ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_EMPTY_FIRST: "1", FAKE_ACP_IMAGE_LOG: imageFile },
			"core-image-nudge",
			context,
		);
		assert.ok(events.find((event) => event.type === "done")?.message);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[image], []]);
	});

	it("does not resend a rejected image on the next turn", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-reject-state-"));
		const promptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-reject-prompt-")), "log");
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-reject-image-")), "log");
		const env = {
			FAKE_ACP_IMAGE_CAP: "1",
			FAKE_ACP_REJECT_IMAGE: "1",
			FAKE_ACP_PROMPT_LOG: promptFile,
			FAKE_ACP_IMAGE_LOG: imageFile,
		};
		const provider = createAcpProvider(testAdapter());
		const system = {
			role: "system",
			content: "sys",
			toolsAdded: [{ name: "read", description: "", parameters: {} }],
		};
		const assistant = (timestamp: number) => ({
			role: "assistant",
			api: "acp-test",
			provider: "test",
			model: "sonnet",
			content: [{ type: "text", text: "ok" }],
			timestamp,
		});
		const run = async (context: unknown) => {
			const events: Array<{ type: string }> = [];
			for await (const event of provider.stream(model, context as never, {
				sessionId: "core-image-reject",
				env,
				cwd: os.tmpdir(),
				stateDir,
			}))
				events.push(event as never);
			return events;
		};
		const firstUser = { role: "user", content: "first", timestamp: 1000 };
		await run({ messages: [system, firstUser] });
		const secondUser = { role: "user", content: [{ type: "text", text: "look" }, image], timestamp: 2000 };
		const second = await run({ messages: [system, firstUser, assistant(1500), secondUser] });
		assert.ok(second.some((event) => event.type === "error"));
		const thirdUser = { role: "user", content: "third", timestamp: 3000 };
		const third = await run({
			messages: [system, firstUser, assistant(1500), secondUser, assistant(2500), thirdUser],
		});
		assert.ok(third.some((event) => event.type === "done"));
		const { dropAllSessions } = await import("../bridge.ts");
		dropAllSessions();
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[], [image], []]);
		const prompts = fs
			.readFileSync(promptFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as string);
		assert.match(prompts[2]!, /\[image\]/);
		assert.match(prompts[2]!, /third/);
	});
});

describe("text-only path policies and context usage", () => {
	async function runText(adapter: AcpAdapter, env: Record<string, string> = {}, context = plainContext) {
		const provider = createAcpProvider(adapter);
		const stream = provider.stream(model, context, {
			env: { PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
		});
		const events: unknown[] = [];
		for await (const event of stream) events.push(event);
		return events as Array<{
			type: string;
			message?: {
				content: Array<{ type: string; text?: string }>;
				usage: { input: number; output: number; totalTokens: number };
			};
			error?: { errorMessage?: string };
		}>;
	}

	const transient = {
		transient: {
			detect: (text: string) => text.includes("plan model not specified"),
			maxRetries: 2,
			pauseMs: 1,
			errorText: "Test could not load its catalog.",
		},
	};

	it("retries a transient startup error on a fresh session without streaming its text", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-transient-"));
		const events = await runText(testAdapter(transient), {
			FAKE_ACP_TRANSIENT_FIRST: "1",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
		});
		const done = events.find((event) => event.type === "done");
		const text = done?.message?.content.map((block) => block.text ?? "").join("") ?? "";
		assert.match(text, /answer after transient/);
		assert.doesNotMatch(text, /plan model not specified/);
	});

	it("reports a persistent transient startup error without nudging", async () => {
		const events = await runText(testAdapter(transient), { FAKE_ACP_TRANSIENT_ALWAYS: "1" });
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Test could not load its catalog.");
	});

	it("continues a prompt that ended with only thoughts and sums usage", async () => {
		const events = await runText(testAdapter(), { FAKE_ACP_EMPTY_FIRST: "1" });
		const done = events.find((event) => event.type === "done");
		assert.match(done?.message?.content.map((block) => block.text ?? "").join("") ?? "", /answer after nudge/);
		assert.equal(done?.message?.usage.input, 20);
		assert.equal(done?.message?.usage.output, 10);
		assert.equal(done?.message?.usage.totalTokens, 30);
	});

	it("fails after two nudges when every prompt ends with only thoughts", async () => {
		const events = await runText(testAdapter(), { FAKE_ACP_EMPTY_ALWAYS: "1" });
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.error?.errorMessage, "Test ended the turn without an answer.");
	});

	it("reports the agent's context size from usage_update.used, not the summed billing usage", async () => {
		const events = await runText(testAdapter(), { FAKE_ACP_USAGE_USED: "12345", FAKE_ACP_RESULT_USAGE: "1" });
		const done = events.find((event) => event.type === "done");
		assert.equal(done?.message?.usage.input, 10);
		assert.equal(done?.message?.usage.output, 5);
		assert.equal(done?.message?.usage.totalTokens, 12345);
	});

	it("sends the current input's images on the text-only path", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-text-image-")), "log");
		const context = {
			messages: [{ role: "user", content: [{ type: "text", text: "what is this?" }, image] }],
		} as never;
		const events = await runText(
			testAdapter(),
			{ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_IMAGE_LOG: imageFile },
			context,
		);
		assert.ok(events.find((event) => event.type === "done")?.message);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[image]]);
	});

	it("does not resend images with an empty-answer nudge on the text-only path", async () => {
		const image = { type: "image", data: "QUJD", mimeType: "image/png" };
		const imageFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-text-nudge-image-")), "log");
		const context = {
			messages: [{ role: "user", content: [{ type: "text", text: "what is this?" }, image] }],
		} as never;
		const events = await runText(
			testAdapter(),
			{ FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_EMPTY_FIRST: "1", FAKE_ACP_IMAGE_LOG: imageFile },
			context,
		);
		assert.ok(events.find((event) => event.type === "done")?.message);
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[image], []]);
	});
});

describe("compaction fold on the text path", () => {
	const COMPACTION_SYSTEM =
		"You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.";
	const INSTRUCTIONS =
		"The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work. Use this EXACT format: ## Goal ...";

	function compactionContext(body: string, instructions = INSTRUCTIONS) {
		const user = `<conversation>\n${body}\n</conversation>\n\n${instructions}`;
		return {
			messages: [
				{ role: "system", content: COMPACTION_SYSTEM, timestamp: 1 },
				{ role: "user", content: [{ type: "text", text: user }], timestamp: 2 },
			],
		} as never;
	}

	async function runCompaction(
		adapter: AcpAdapter,
		env: Record<string, string>,
		body: string,
		signal?: AbortSignal,
		instructions?: string,
	) {
		const provider = createAcpProvider(adapter);
		const stream = provider.stream(model, compactionContext(body, instructions), {
			env: { PATH: process.env.PATH ?? "", ...env },
			cwd: os.tmpdir(),
			...(signal === undefined ? {} : { signal }),
		});
		const events: unknown[] = [];
		for await (const event of stream) events.push(event);
		return events as Array<{
			type: string;
			reason?: string;
			message?: {
				content: Array<{ type: string; text?: string }>;
				usage: { input: number; output: number; totalTokens: number };
			};
			error?: { errorMessage?: string };
		}>;
	}

	function readPrompts(logPath: string): string[] {
		if (!fs.existsSync(logPath)) return [];
		return fs
			.readFileSync(logPath, "utf8")
			.trim()
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => JSON.parse(line) as string);
	}

	function logFile(prefix: string): string {
		return path.join(fs.mkdtempSync(path.join(os.tmpdir(), prefix)), "prompts");
	}

	const bodyOf = (count: number, filler = "detail ".repeat(30)) =>
		Array.from({ length: count }, (_, i) => `[User]: message ${i} ${filler}`).join("\n\n");

	const digestOf = (prompt: string) => crypto.createHash("sha1").update(prompt).digest("hex").slice(0, 12);

	it("sends no images with a compaction prompt", async () => {
		const imageFile = logFile("acp-compaction-image-");
		const context = compactionContext(bodyOf(2)) as { messages: Array<{ role: string; content: unknown }> };
		const user = context.messages[1]!;
		user.content = [...(user.content as unknown[]), { type: "image", data: "QUJD", mimeType: "image/png" }];
		const provider = createAcpProvider(testAdapter());
		for await (const _event of provider.stream(model, context as never, {
			env: { PATH: process.env.PATH ?? "", FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_IMAGE_LOG: imageFile },
			cwd: os.tmpdir(),
		})) {
			// drain
		}
		const images = fs
			.readFileSync(imageFile, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[]]);
	});

	it("folds an oversized compaction prompt into ordered steps carrying the earlier summary", async () => {
		const log = logFile("acp-fold-");
		const budget = 4_000;
		const events = await runCompaction(testAdapter({ promptBudgetBytes: budget }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(30));
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2, `expected a fold, got ${prompts.length} prompt(s)`);
		for (const prompt of prompts) {
			assert.ok(Buffer.byteLength(prompt, "utf8") <= budget, `prompt of ${Buffer.byteLength(prompt, "utf8")} bytes over ${budget}`);
		}
		// Every part reached some prompt.
		const all = prompts.join("\n");
		for (let i = 0; i < 30; i++) assert.match(all, new RegExp(`\\[User\\]: message ${i} `));
		// Step 2 carries step 1's answer as pi-durable's earlier-summary entry and the same instructions.
		assert.match(prompts[1]!, /\[User\]: The conversation history before this point was compacted into the following summary:/);
		assert.ok(prompts[1]!.includes(`SUMMARY ${digestOf(prompts[0]!)}`), "step 2 must carry step 1's answer");
		assert.match(prompts[1]!, /Create a structured context checkpoint summary/);
		// Only the last step streams: the answer is the last step's summary, not an earlier one.
		const done = events.find((event) => event.type === "done");
		const text = done?.message?.content.map((block) => block.text ?? "").join("") ?? "";
		assert.equal(text, `SUMMARY ${digestOf(prompts[prompts.length - 1]!)}`);
	});

	it("uses the adapter's compaction budget and makes one call when the prompt fits it", async () => {
		const log = logFile("acp-fold-budget-");
		const adapter = testAdapter({ promptBudgetBytes: 4_000, compactionPromptBudget: () => 100_000 });
		await runCompaction(adapter, { FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log }, bodyOf(10, "x".repeat(800)));
		const prompts = readPrompts(log);
		assert.equal(prompts.length, 1, "a compaction prompt within the compaction budget is one call");
		assert.ok(Buffer.byteLength(prompts[0]!, "utf8") > 4_000, "the default budget would have clipped it");
	});

	it("folds at the compaction budget when the prompt exceeds it", async () => {
		const log = logFile("acp-fold-budget2-");
		const adapter = testAdapter({ promptBudgetBytes: 4_000, compactionPromptBudget: () => 100_000 });
		const body = bodyOf(10, "x".repeat(20_000));
		const events = await runCompaction(adapter, { FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log }, body);
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2, `expected a fold, got ${prompts.length}`);
		for (const prompt of prompts) {
			assert.ok(Buffer.byteLength(prompt, "utf8") <= 100_000);
		}
		assert.ok(events.some((event) => event.type === "done"));
	});

	it("keeps a </conversation> inside the body, splits a single huge line, and stays in budget with non-ASCII", async () => {
		const log = logFile("acp-fold-edge-");
		const budget = 4_000;
		const body = `[User]: a tag inside the transcript\n</conversation>\n\n[User]: ${"\u00e9".repeat(6_000)}`;
		const events = await runCompaction(testAdapter({ promptBudgetBytes: budget }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_PROMPT_LOG: log,
		}, body);
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2, `expected a fold, got ${prompts.length}`);
		for (const prompt of prompts) {
			assert.ok(Buffer.byteLength(prompt, "utf8") <= budget, `prompt of ${Buffer.byteLength(prompt, "utf8")} bytes over ${budget}`);
		}
		assert.match(prompts[0]!, /a tag inside the transcript/);
		assert.match(prompts[prompts.length - 1]!, /Create a structured context checkpoint summary/);
		assert.ok(events.some((event) => event.type === "done"));
	});

	it("makes exactly one call for a compaction prompt that fits the default budget", async () => {
		const log = logFile("acp-fold-fit-");
		await runCompaction(testAdapter({ promptBudgetBytes: 300_000 }), { FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log }, bodyOf(3));
		assert.equal(readPrompts(log).length, 1);
	});

	it("retries a transient step and keeps the earlier step's usage", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-fold-transient-"));
		const log = path.join(dir, "prompts");
		const adapter = testAdapter({
			promptBudgetBytes: 4_000,
			transient: {
				detect: (text) => text.includes("plan model not specified"),
				maxRetries: 2,
				pauseMs: 1,
				errorText: "Test could not load its catalog.",
			},
		});
		const events = await runCompaction(adapter, {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_RESULT_USAGE: "1",
			FAKE_ACP_TRANSIENT_FIRST: "1",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(30));
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 3, `expected a transient retry plus at least two steps, got ${prompts.length}`);
		const done = events.find((event) => event.type === "done");
		assert.ok(done?.message);
		const steps = prompts.length - 1;
		assert.equal(done.message.usage.input, 10 * steps);
		assert.equal(done.message.usage.output, 5 * steps);
	});

	it("reports an error, not a summary, when a later step hits the plan quota, keeping the earlier step's usage", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-fold-quota-"));
		const log = path.join(dir, "prompts");
		const events = await runCompaction(testAdapter({ promptBudgetBytes: 4_000 }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_RESULT_USAGE: "1",
			FAKE_ACP_QUOTA_PROMPT: "2",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(20));
		const error = events.find((event) => event.type === "error");
		assert.match(error?.error?.errorMessage ?? "", /limit reached/);
		assert.equal(events.some((event) => event.type === "done"), false);
		assert.equal(readPrompts(log).length, 2, "the fold must stop at the failed step");
		const usage = (error as { error?: { usage?: { input: number; output: number } } }).error?.usage;
		assert.equal(usage?.input, 10, "step 1's paid usage must survive step 2's failure");
		assert.equal(usage?.output, 5);
	});

	it("ends the fold on a truncated middle step instead of accepting its summary", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-fold-length-"));
		const log = path.join(dir, "prompts");
		const events = await runCompaction(testAdapter({ promptBudgetBytes: 4_000 }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_STOP_PROMPT: "1",
			FAKE_ACP_STOP_REASON: "max_tokens",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(30));
		assert.equal(readPrompts(log).length, 1, "a length stop in step 1 must not start step 2");
		const done = events.find((event) => event.type === "done");
		assert.equal(done?.reason, "length");
		assert.equal(events[0]?.type, "start");
	});

	it("keeps a middle step's thoughts and text out of the streamed answer", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-fold-thought-"));
		const log = path.join(dir, "prompts");
		const events = await runCompaction(testAdapter({ promptBudgetBytes: 4_000 }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_THOUGHT_PROMPT: "1",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(30));
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2);
		const done = events.find((event) => event.type === "done");
		const content = done?.message?.content ?? [];
		assert.equal(content.some((block) => block.type === "thinking"), false, "a middle step's thoughts must not stream");
		assert.equal(
			content.map((block) => block.text ?? "").join(""),
			`SUMMARY ${digestOf(prompts[prompts.length - 1]!)}`,
		);
	});

	it("keeps /compact focus instructions on every step", async () => {
		const log = logFile("acp-fold-focus-");
		const focus = `${INSTRUCTIONS}\n\nAdditional focus: focus on auth`;
		await runCompaction(testAdapter({ promptBudgetBytes: 4_000 }), { FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log }, bodyOf(30), undefined, focus);
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2);
		for (const prompt of prompts) assert.match(prompt, /Additional focus: focus on auth/);
	});

	it("clips an oversized step summary so the next step stays in budget", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-fold-bigsummary-"));
		const log = path.join(dir, "prompts");
		const budget = 4_000;
		const events = await runCompaction(testAdapter({ promptBudgetBytes: budget }), {
			FAKE_ACP_ECHO_SUMMARY: "1",
			FAKE_ACP_BIG_SUMMARY_PROMPT: "1",
			FAKE_ACP_BIG_SUMMARY_BYTES: "20000",
			FAKE_ACP_COUNT_FILE: path.join(dir, "count"),
			FAKE_ACP_PROMPT_LOG: log,
		}, bodyOf(30));
		const prompts = readPrompts(log);
		assert.ok(prompts.length >= 2);
		for (const prompt of prompts) {
			assert.ok(Buffer.byteLength(prompt, "utf8") <= budget, `prompt of ${Buffer.byteLength(prompt, "utf8")} bytes over ${budget}`);
		}
		assert.match(prompts[1]!, /summary truncated to fit the fold budget/);
		assert.ok(events.some((event) => event.type === "done"));
	});

	it("sends a compaction prompt that fits the budget exactly without clipping it", async () => {
		const log = logFile("acp-fold-boundary-");
		const body = bodyOf(3);
		const user = `<conversation>\n${body}\n</conversation>\n\n${INSTRUCTIONS}`;
		const exact = Buffer.byteLength(`System:\n${COMPACTION_SYSTEM}\n\nUser:\n${user}`, "utf8");
		// Within the ~70 bytes buildPromptText reserves for omission markers: the old path would clip it.
		const adapter = testAdapter({ promptBudgetBytes: exact - 10 });
		await runCompaction(adapter, { FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log }, body);
		const prompts = readPrompts(log);
		assert.equal(prompts.length, 1);
		assert.equal(Buffer.byteLength(prompts[0]!, "utf8"), exact);
		assert.equal(prompts[0]!.includes("[truncated]"), false);
	});

	it("stops before the next step when aborted", async () => {
		const log = logFile("acp-fold-abort-");
		const controller = new AbortController();
		const eventsPromise = runCompaction(
			testAdapter({ promptBudgetBytes: 4_000 }),
			{ FAKE_ACP_ECHO_SUMMARY: "1", FAKE_ACP_PROMPT_LOG: log, FAKE_ACP_DELAY_MS: "150" },
			bodyOf(30),
			controller.signal,
		);
		// Abort once step 2 is in flight: step 3 must not start.
		for (let i = 0; i < 200 && readPrompts(log).length < 2; i++) await new Promise((r) => setTimeout(r, 20));
		controller.abort();
		const events = await eventsPromise;
		const error = events.find((event) => event.type === "error");
		assert.equal(error?.reason, "aborted");
		assert.equal(readPrompts(log).length, 2);
	});
});

describe("compaction fold planning", () => {
	it("splits a serialized conversation into parts that rejoin to the body and stay in budget", () => {
		const body = Array.from({ length: 40 }, (_, i) => `[User]: m${i} ${"w".repeat(90)}\n\n[Assistant]: r${i} ${"v".repeat(90)}`).join("\n\n");
		const parts = splitByBudget(body, 2_000);
		assert.ok(parts.length > 1);
		assert.equal(parts.join(""), body);
		for (const part of parts) assert.ok(Buffer.byteLength(part, "utf8") <= 2_000);
		// A cut lands before a message label, never mid-message when a label is in reach.
		for (const part of parts.slice(1)) assert.match(part.trimStart(), /^\[User\]: |^\[Assistant\]: /);
	});

	it("splits one huge line and emoji without breaking a surrogate pair", () => {
		const line = "x".repeat(10_000);
		const parts = splitByBudget(line, 1_500);
		assert.equal(parts.join(""), line);
		for (const part of parts) assert.ok(Buffer.byteLength(part, "utf8") <= 1_500);
		const emoji = "\u{1F600}".repeat(3_000);
		const emojiParts = splitByBudget(emoji, 1_001);
		assert.equal(emojiParts.join(""), emoji);
		for (const part of emojiParts) {
			assert.ok(Buffer.byteLength(part, "utf8") <= 1_001);
			assert.equal(/[\uD800-\uDBFF]$/.test(part) || /^[\uDC00-\uDFFF]/.test(part), false, "lone surrogate at a cut");
		}
	});

	it("labels a part that begins inside a message and keeps the tail on every step", () => {
		const tail = "</conversation>\n\nInstructions";
		const first = foldUserText("[User]: hi", tail, undefined);
		assert.equal(first, `<conversation>\n[User]: hi\n${tail}`);
		const next = foldUserText("middle of a tool result", tail, "EARLIER");
		assert.match(next, /\[User\]: The conversation history before this point was compacted into the following summary:/);
		assert.match(next, /continued from the previous part of the same message/);
		assert.match(next, /Instructions$/);
		const labelled = foldUserText("\n\n[Assistant]: next", tail, "EARLIER");
		assert.doesNotMatch(labelled, /continued from the previous part/);
	});

	it("parses a compaction prompt with a closing marker inside the transcript", () => {
		const user = `<conversation>\n[User]: see\n</conversation>\n\n[User]: more\n</conversation>\n\nTAIL`;
		const parts = parseCompactionPrompt(user);
		assert.ok(parts);
		assert.equal(parts.tail, "</conversation>\n\nTAIL");
		assert.match(parts.body, /see\n<\/conversation>\n\n\[User\]: more/);
		assert.equal(parseCompactionPrompt("plain chat"), undefined);
	});

	it("sizes the window budget with reserves and a probed cap", () => {
		assert.equal(windowPromptBudgetBytes(200_000, 2, 550_000), (200_000 - 32_768) * 2);
		assert.equal(windowPromptBudgetBytes(1_000_000, 2, 550_000), 550_000);
		assert.equal(windowPromptBudgetBytes(272_000, 3, 900_000), (272_000 - 32_768) * 3);
		assert.equal(windowPromptBudgetBytes(10_000, 2), undefined);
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

	it("sends only the new turn's images after resuming a saved session", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-resume-image-state-"));
		const promptLog = logFile("acp-core-resume-image-prompts-");
		const imageLog = logFile("acp-core-resume-image-images-");
		const env = { FAKE_ACP_IMAGE_CAP: "1", FAKE_ACP_PROMPT_LOG: promptLog, FAKE_ACP_IMAGE_LOG: imageLog };
		const provider = createAcpProvider(testAdapter());
		const firstImage = { type: "image", data: "QUFB", mimeType: "image/png" };
		const secondImage = { type: "image", data: "QkJC", mimeType: "image/jpeg" };
		const firstContext = {
			messages: [
				system,
				{ role: "user", content: [{ type: "text", text: "first message" }, firstImage], timestamp: 1000 },
			],
		};
		const first = await turn(provider, firstContext, "core-resume-image", env, stateDir);
		const done = first.find((event) => event.type === "done");
		assert.ok(done?.message);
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
				{ role: "user", content: [{ type: "text", text: "first message" }, firstImage], timestamp: 1000 },
				assistant,
				{ role: "user", content: [{ type: "text", text: "second message" }, secondImage], timestamp: 6000 },
			],
		};
		await turn(provider, secondContext, "core-resume-image", env, stateDir);
		dropAllSessions();
		const images = lines(imageLog).map((line) => JSON.parse(line) as unknown[]);
		assert.deepEqual(images, [[firstImage], [secondImage]]);
		const prompts = lines(promptLog).map((line) => JSON.parse(line) as string);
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
		const replacement = readSaved(stateDir, sessionKey("Test", "core-resume-compact"));
		assert.ok(replacement && fs.existsSync(replacement.cwd), "the replacement must keep its working directory");
		dropAllSessions();
		assert.deepEqual(lines(sessionLog), ["new", "new"]);
	});

	it("refreshes a reused folder so prune keeps it before a record exists", async () => {
		const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-core-state-"));
		// pruneSaved returns early when no record was ever written.
		await writeSaved(stateDir, "other", {
			acpSessionId: "x",
			cwd: "",
			messageCount: 1,
			lastTimestamp: 1,
			updatedAt: Date.now(),
		});
		const key = sessionKey("Test", "core-store-touch");
		const cwd = sessionCwd(stateDir, key);
		const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
		fs.utimesSync(cwd, old, old);
		sessionCwd(stateDir, key);
		await pruneSaved(stateDir);
		assert.equal(fs.existsSync(cwd), true);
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
		const replacement = readSaved(stateDir, sessionKey("Test", "core-resume-2"));
		assert.ok(replacement && fs.existsSync(replacement.cwd), "the replacement must keep its working directory");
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
