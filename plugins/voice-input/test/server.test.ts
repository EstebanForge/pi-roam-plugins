import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type { Ctx } from "@earendil-works/pi-roam/v1";
import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS, type VoiceInputSettings } from "../config.ts";
import { polish, probe, transcribe } from "../server.ts";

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

const person = { principal: { kind: "person", person: "p1", name: "Esteban" } } as unknown as Ctx;
const worker = { principal: { kind: "worker", session: "s1" } } as unknown as Ctx;

function request(body: Uint8Array, json?: unknown, query = ""): HttpRequest {
	return {
		body: async function* () {
			yield body;
		},
		json: async () => json,
		query: new URLSearchParams(query),
	} as unknown as HttpRequest;
}

function settingsOf(over: Partial<VoiceInputSettings> = {}): VoiceInputSettings {
	return { ...DEFAULTS, ...over };
}

describe("server routes", () => {
	it("refuses anyone but a person", async () => {
		const settings = settingsOf();
		assert.deepEqual(await probe(request(new Uint8Array()), worker, settings), { kind: "error", status: 403 });
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), worker, settings), {
			kind: "error",
			status: 403,
		});
		assert.deepEqual(await polish(request(new Uint8Array()), worker, settings), { kind: "error", status: 403 });
	});

	it("asks for the workspace whose settings apply", async () => {
		assert.deepEqual(await probe(request(new Uint8Array()), person), { kind: "error", status: 400 });
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), person), { kind: "error", status: 400 });
		assert.deepEqual(await polish(request(new Uint8Array(), { text: "x" }), person), { kind: "error", status: 400 });
	});

	it("probes the sidecar's health and the polish switch", async () => {
		const healthy = await fake((req, _body, res) => {
			if (req.url === "/healthz") res.writeHead(200).end("ok");
			else res.writeHead(404).end();
		});
		const off = await probe(request(new Uint8Array()), person, settingsOf({ sidecar: healthy.addr }));
		assert.deepEqual(off, { kind: "json", value: { configured: true, healthy: true, enhance: false } });
		const on = await probe(
			request(new Uint8Array()),
			person,
			settingsOf({ sidecar: healthy.addr, polish: true, keyEnv: "VOICE_TEST_KEY" }),
		);
		// No such environment variable: polish is not available.
		assert.deepEqual(on, { kind: "json", value: { configured: true, healthy: true, enhance: false } });
		const none = await probe(request(new Uint8Array()), person, settingsOf({ sidecar: "" }));
		assert.deepEqual(none, { kind: "json", value: { configured: false, healthy: false, enhance: false } });
	});

	it("relays a clip to the sidecar and answers its text", async () => {
		const sidecar = await fake((req, body, res) => {
			assert.equal(req.url, "/transcribe");
			assert.deepEqual([...body], [7, 8]);
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ text: "hola" }));
		});
		const settings = settingsOf({ sidecar: sidecar.addr });
		const answer = await transcribe(request(new Uint8Array([7, 8])), person, settings);
		assert.deepEqual(answer, { kind: "json", value: { text: "hola" } });
		// An empty clip is the request's own error.
		assert.deepEqual(await transcribe(request(new Uint8Array()), person, settings), { kind: "error", status: 400 });
		// No sidecar configured: nothing to relay to.
		assert.deepEqual(await transcribe(request(new Uint8Array([7])), person, settingsOf({ sidecar: "" })), {
			kind: "error",
			status: 404,
		});
	});

	it("maps a refusing or unreachable sidecar to an error status", async () => {
		const refusing = await fake((_req, _body, res) => res.writeHead(415).end("want wav"));
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), person, settingsOf({ sidecar: refusing.addr })), {
			kind: "error",
			status: 415,
		});
		const closed = await fake((_req, _body, res) => res.end());
		await closed.close();
		assert.deepEqual(await transcribe(request(new Uint8Array([1])), person, settingsOf({ sidecar: closed.addr })), {
			kind: "error",
			status: 502,
		});
	});

	it("polishes only when switched on, given a prompt and a key", async () => {
		const off = await polish(request(new Uint8Array(), { text: "hola" }), person, settingsOf());
		assert.deepEqual(off, { kind: "error", status: 404 });
		// Switched on but no key in the environment.
		const keyless = await polish(
			request(new Uint8Array(), { text: "hola" }),
			person,
			settingsOf({ polish: true, keyEnv: "VOICE_TEST_MISSING_KEY" }),
		);
		assert.deepEqual(keyless, { kind: "error", status: 404 });
		process.env.VOICE_TEST_KEY = "test-key";
		try {
			const on = settingsOf({ polish: true, keyEnv: "VOICE_TEST_KEY" });
			const blank = await polish(request(new Uint8Array(), { text: "   " }), person, on);
			assert.deepEqual(blank, { kind: "error", status: 400 });
			const malformed = await polish(request(new Uint8Array(), null), person, on);
			assert.deepEqual(malformed, { kind: "error", status: 400 });
			let asked: { text?: string; model?: string; apiKey?: string; prompt?: string } = {};
			const answered = await polish(
				request(new Uint8Array(), { text: " hola mundo " }),
				person,
				on,
				async (args) => {
					asked = { text: args.text, model: args.model, apiKey: args.apiKey, prompt: args.prompt };
					return "Hola, mundo.";
				},
			);
			assert.deepEqual(answered, { kind: "json", value: { text: "Hola, mundo." } });
			assert.equal(asked.text, "hola mundo");
			assert.equal(asked.model, "gemini-3.5-flash-lite");
			assert.equal(asked.apiKey, "test-key");
			assert.equal(asked.prompt, DEFAULTS.prompt);
			const failed = await polish(request(new Uint8Array(), { text: "hola" }), person, on, async () => {
				throw new Error("gemini down");
			});
			assert.deepEqual(failed, { kind: "error", status: 502 });
		} finally {
			delete process.env.VOICE_TEST_KEY;
		}
	});
});
