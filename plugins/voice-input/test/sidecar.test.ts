import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { sidecarHealthy, transcribeAt } from "../lib/sidecar.ts";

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

describe("sidecar relay", () => {
	it("probes /healthz", async () => {
		const healthy = await fake((req, _body, res) => {
			assert.equal(req.url, "/healthz");
			res.writeHead(200).end("ok");
		});
		assert.equal(await sidecarHealthy(healthy.addr), true);
		const sick = await fake((_req, _body, res) => {
			res.writeHead(500).end("no");
		});
		assert.equal(await sidecarHealthy(sick.addr), false);
	});

	it("reports an absent sidecar as unhealthy", async () => {
		const closed = await fake((_req, _body, res) => res.end());
		await closed.close();
		assert.equal(await sidecarHealthy(closed.addr, 300), false);
	});

	it("relays a WAV body to /transcribe and answers its text", async () => {
		const wav = new Uint8Array([1, 2, 3, 4]);
		let got: Buffer | undefined;
		let type: string | undefined;
		const sidecar = await fake((req, body, res) => {
			assert.equal(req.method, "POST");
			assert.equal(req.url, "/transcribe");
			got = body;
			type = req.headers["content-type"];
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ text: "hola mundo" }));
		});
		const answer = await transcribeAt(sidecar.addr, wav);
		assert.deepEqual(answer, { kind: "text", text: "hola mundo" });
		assert.deepEqual([...(got ?? Buffer.alloc(0))], [1, 2, 3, 4]);
		assert.equal(type, "audio/wav");
	});

	it("passes a sidecar refusal's status through and a bad body as 502", async () => {
		const refusing = await fake((_req, _body, res) => {
			res.writeHead(413, { "Content-Type": "text/plain" }).end("clip too large");
		});
		assert.deepEqual(await transcribeAt(refusing.addr, new Uint8Array([1])), { kind: "error", status: 413 });
		const garbled = await fake((_req, _body, res) => {
			res.writeHead(200).end("not json");
		});
		assert.deepEqual(await transcribeAt(garbled.addr, new Uint8Array([1])), { kind: "error", status: 502 });
		const empty = await fake((_req, _body, res) => {
			res.writeHead(200).end(JSON.stringify({ text: 5 }));
		});
		assert.deepEqual(await transcribeAt(empty.addr, new Uint8Array([1])), { kind: "error", status: 502 });
	});

	it("rejects when the sidecar is unreachable", async () => {
		const closed = await fake((_req, _body, res) => res.end());
		await closed.close();
		await assert.rejects(transcribeAt(closed.addr, new Uint8Array([1])));
	});
});
