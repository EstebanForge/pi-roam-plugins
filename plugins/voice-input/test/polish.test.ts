import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { polishText } from "../lib/polish.ts";

type Fake = { readonly base: string; readonly close: () => Promise<void> };

const open: Fake[] = [];

function fake(handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void): Promise<Fake> {
	return new Promise((resolve) => {
		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => handler(req, Buffer.concat(chunks).toString("utf8"), res));
		});
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo;
			const made: Fake = {
				base: `http://127.0.0.1:${port}/v1beta`,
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

describe("polish", () => {
	it("sends one text-only generateContent call and answers its text", async () => {
		let seen: { url?: string; key?: string | string[]; body?: Record<string, unknown> } = {};
		const gemini = await fake((req, body, res) => {
			seen = { url: req.url, key: req.headers["x-goog-api-key"], body: JSON.parse(body) as Record<string, unknown> };
			res.writeHead(200, { "Content-Type": "application/json" }).end(
				JSON.stringify({ candidates: [{ content: { parts: [{ text: " Hola, mundo. " }] } }] }),
			);
		});
		const out = await polishText({
			text: "hola mundo",
			model: "gemini-3.5-flash-lite",
			apiKey: "test-key",
			prompt: "Clean it.",
			base: gemini.base,
		});
		assert.equal(out, "Hola, mundo.");
		assert.equal(seen.url, "/v1beta/models/gemini-3.5-flash-lite:generateContent");
		assert.equal(seen.key, "test-key");
		const body = seen.body ?? {};
		assert.deepEqual(body.systemInstruction, { parts: [{ text: "Clean it." }] });
		assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: "hola mundo" }] }]);
		assert.deepEqual(body.generationConfig, { temperature: 0, thinkingConfig: { thinkingLevel: "MINIMAL" } });
	});

	it("throws on a refusal, an empty reply or no candidate", async () => {
		const refusing = await fake((_req, _body, res) => res.writeHead(500).end("{}"));
		await assert.rejects(
			polishText({ text: "x", model: "m", apiKey: "k", prompt: "p", base: refusing.base }),
			/gemini status 500/,
		);
		const blank = await fake((_req, _body, res) =>
			res.writeHead(200).end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "   " }] } }] })),
		);
		await assert.rejects(polishText({ text: "x", model: "m", apiKey: "k", prompt: "p", base: blank.base }), /empty/);
		const none = await fake((_req, _body, res) => res.writeHead(200).end(JSON.stringify({ candidates: [] })));
		await assert.rejects(polishText({ text: "x", model: "m", apiKey: "k", prompt: "p", base: none.base }), /empty/);
	});
});
