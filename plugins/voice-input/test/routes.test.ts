import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type { Ctx } from "@earendil-works/pi-roam/v1";
import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS, type VoiceInputSettings } from "../config.ts";
import { VoiceRuntime } from "../lib/runtime.ts";
import { createVoiceRoutes } from "../routes.ts";

type Fake = { readonly addr: string; readonly close: () => Promise<void> };

const open: Fake[] = [];

function fake(handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void): Promise<Fake> {
	return new Promise((resolve) => {
		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => handler(req, Buffer.concat(chunks), res));
		});
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo;
			const made: Fake = {
				addr: `127.0.0.1:${port}`,
				close: () =>
					new Promise<void>((done) => {
						server.close(() => done());
					}),
			};
			open.push(made);
			resolve(made);
		});
	});
}

afterEach(async () => {
	for (const each of open.splice(0)) await each.close();
});

const runtime = new VoiceRuntime({ cacheDir: "", home: "/nonexistent", pluginDir: undefined });
const { log, polish, probe, transcribe } = createVoiceRoutes(runtime);

const person = { principal: { kind: "person", person: "p1", name: "Esteban" } } as unknown as Ctx;
const worker = { principal: { kind: "worker", session: "s1" } } as unknown as Ctx;

function request(body: Uint8Array, json?: unknown): HttpRequest {
	return {
		body: async function* () {
			yield body;
		},
		json: async () => json,
		query: new URLSearchParams(),
	} as unknown as HttpRequest;
}

function settingsOf(over: Partial<VoiceInputSettings> = {}): VoiceInputSettings {
	// A key env name that is not set: the tests must not see the machine's own GEMINI_API_KEY.
	return { ...DEFAULTS, own: false, keyEnv: "VOICE_TEST_MISSING_KEY", ...over };
}

describe("voice routes", () => {
	it("refuses anyone but a person", async () => {
		const settings = settingsOf();
		assert.deepEqual(await probe(request(new Uint8Array()), worker, settings), { kind: "error", status: 403 });
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), worker, settings), {
			kind: "error",
			status: 403,
		});
		assert.deepEqual(await polish(request(new Uint8Array()), worker, settings), { kind: "error", status: 403 });
		assert.deepEqual(await log(request(new Uint8Array(), { client: "c", events: [] }), worker), {
			kind: "error",
			status: 403,
		});
	});

	it("asks for the workspace whose settings apply", async () => {
		assert.deepEqual(await probe(request(new Uint8Array()), person), { kind: "error", status: 400 });
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), person), { kind: "error", status: 400 });
		assert.deepEqual(await polish(request(new Uint8Array(), { text: "x" }), person), { kind: "error", status: 400 });
	});

	it("probes where speech runs and whether it is ready", async () => {
		const healthy = await fake((req, _body, res) => {
			if (req.url === "/healthz") res.writeHead(200).end("ok");
			else res.writeHead(404).end();
		});
		const ready = await probe(request(new Uint8Array()), person, settingsOf({ sidecar: healthy.addr }));
		assert.deepEqual(ready, {
			kind: "json",
			value: { mode: "service", setup: { state: "ready", problem: "" }, key: false },
		});
		const closed = await fake((_req, _body, res) => res.end());
		await closed.close();
		const unreachable = await probe(request(new Uint8Array()), person, settingsOf({ sidecar: closed.addr }));
		assert.deepEqual(unreachable, {
			kind: "json",
			value: { mode: "service", setup: { state: "unreachable", problem: closed.addr }, key: false },
		});
		const speech = await probe(request(new Uint8Array()), person, settingsOf({ sidecar: "" }));
		assert.deepEqual(speech, {
			kind: "json",
			value: { mode: "speech", setup: { state: "speech", problem: "" }, key: false },
		});
		// Own mode without a running process manager in a unit test: misconfigured, not a crash.
		const own = await probe(request(new Uint8Array()), person, { ...DEFAULTS, own: true });
		assert.equal((own as unknown as { value: { setup: { state: string } } }).value.setup.state, "misconfigured");
	});

	it("relays a clip to the speech server and answers its text", async () => {
		const sidecar = await fake((req, body, res) => {
			assert.equal(req.url, "/transcribe");
			assert.deepEqual([...body], [7, 8]);
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ text: "hola" }));
		});
		const settings = settingsOf({ sidecar: sidecar.addr });
		assert.deepEqual(await transcribe(request(new Uint8Array([7, 8])), person, settings), {
			kind: "json",
			value: { text: "hola" },
		});
		assert.deepEqual(await transcribe(request(new Uint8Array()), person, settings), { kind: "error", status: 400 });
		assert.deepEqual(await transcribe(request(new Uint8Array([7])), person, settingsOf({ sidecar: "" })), {
			kind: "error",
			status: 404,
		});
		const noProcess = await transcribe(request(new Uint8Array([7])), person, settingsOf({ own: true }));
		assert.equal(noProcess.kind, "error");
		assert.equal((noProcess as { status: number }).status, 503);
		const closed = await fake((_req, _body, res) => res.end());
		await closed.close();
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), person, settingsOf({ sidecar: closed.addr })), {
			kind: "error",
			status: 502,
		});
	});

	it("polishes only with a key, and fails open at the caller", async () => {
		const settings = settingsOf();
		assert.deepEqual(await polish(request(new Uint8Array(), { text: "hola" }), person, settings, undefined, ""), {
			kind: "error",
			status: 404,
		});
		const blank = await polish(
			request(new Uint8Array(), { text: "   " }),
			person,
			settings,
			undefined,
			"k",
			"Clean it.",
		);
		assert.deepEqual(blank, { kind: "error", status: 400 });
		const malformed = await polish(request(new Uint8Array(), null), person, settings, undefined, "k", "Clean it.");
		assert.deepEqual(malformed, { kind: "error", status: 400 });
		let asked: { text?: string; model?: string; apiKey?: string; prompt?: string } = {};
		const answered = await polish(
			request(new Uint8Array(), { text: " hola mundo " }),
			person,
			settings,
			async (args) => {
				asked = { text: args.text, model: args.model, apiKey: args.apiKey, prompt: args.prompt };
				return "Hola, mundo.";
			},
			"test-key",
			"Clean it.",
		);
		assert.deepEqual(answered, { kind: "json", value: { text: "Hola, mundo." } });
		assert.equal(asked.text, "hola mundo");
		assert.equal(asked.model, "gemini-3.5-flash-lite");
		assert.equal(asked.apiKey, "test-key");
		assert.equal(asked.prompt, "Clean it.");
		const failed = await polish(
			request(new Uint8Array(), { text: "hola" }),
			person,
			settings,
			async () => {
				throw new Error("gemini down");
			},
			"k",
			"Clean it.",
		);
		assert.deepEqual(failed, { kind: "error", status: 502 });
	});

	it("takes a batch of the page's log and refuses a malformed one", async () => {
		assert.deepEqual(
			await log(request(new Uint8Array(), { client: "c1", events: [{ t: Date.now(), message: "hello" }] }), person),
			{
				kind: "json",
				value: {},
			},
		);
		const malformed = await log(request(new Uint8Array(), { client: "c1", events: "nope" }), person);
		assert.equal(malformed.kind, "error");
		assert.equal((malformed as { status: number }).status, 400);
	});
});
