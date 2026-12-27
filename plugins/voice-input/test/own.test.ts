import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { ownBinary, ownHealthy, ownModelDir } from "../lib/own.ts";

describe("own speech server helpers", () => {
	it("uses the configured paths, or the author's layout when blank", () => {
		assert.equal(ownBinary("/usr/local/bin/dictate-sidecar"), "/usr/local/bin/dictate-sidecar");
		assert.ok(ownBinary("", { PATH: "" }).endsWith("/Apps/sherpa-onnx/dictate-sidecar/dictate-sidecar"));
		assert.equal(ownModelDir("/models/parakeet"), "/models/parakeet");
		assert.ok(ownModelDir("").endsWith("/.local/share/sherpa-onnx/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"));
		assert.equal(ownModelDir("~/m").endsWith("/m"), true);
	});

	it("checks /healthz", async () => {
		const server = http.createServer((req, res) => {
			if (req.url === "/healthz") res.writeHead(200).end("ok");
			else res.writeHead(404).end();
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const { port } = server.address() as AddressInfo;
		try {
			assert.equal(await ownHealthy(`127.0.0.1:${port}`), true);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
		assert.equal(await ownHealthy(`127.0.0.1:${port}`, 200), false);
	});
});
