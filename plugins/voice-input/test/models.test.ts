import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	cacheModelDir,
	downloadFiles,
	legacyModelDir,
	MODEL_BYTES,
	MODEL_FILES,
	ModelDownload,
	modelReady,
} from "../lib/models.ts";

function fakeFile(name: string, text: string) {
	const bytes = Buffer.from(text);
	return { name, size: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function fakeFetch(files: Record<string, string>, calls?: string[]): typeof fetch {
	return (async (url: string) => {
		calls?.push(url);
		const name = String(url).split("/").pop() ?? "";
		if (!(name in files)) return new Response("nope", { status: 404 });
		return new Response(files[name]);
	}) as unknown as typeof fetch;
}

describe("the Parakeet model download", () => {
	it("names the cache and legacy folders and knows the model's size", () => {
		assert.equal(cacheModelDir("/cache").endsWith("/estebanforge.voiceinput/models/parakeet-tdt-0.6b-v3-int8"), true);
		assert.equal(
			legacyModelDir("/home/x").endsWith("/.local/share/sherpa-onnx/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"),
			true,
		);
		assert.equal(MODEL_FILES.length, 4);
		assert.ok(MODEL_BYTES > 600_000_000);
		assert.match(MODEL_FILES[0].sha256, /^[0-9a-f]{64}$/);
	});

	it("downloads each file, checks its size and hash, and leaves nothing behind on a mismatch", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vi-model-"));
		try {
			const files = [fakeFile("a.bin", "hello"), fakeFile("b.txt", "world")];
			const seen: number[] = [];
			await downloadFiles(dir, files, "https://example.test/", (done) => seen.push(done), {
				fetch: fakeFetch({ "a.bin": "hello", "b.txt": "world" }),
			});
			assert.equal(modelReady(dir, files), true);
			assert.equal(seen.at(-1), files[0].size + files[1].size);
			assert.equal(readFileSync(join(dir, "b.txt"), "utf8"), "world");
			// A wrong hash is refused and leaves no part file.
			const bad = [fakeFile("c.bin", "good")];
			await assert.rejects(
				downloadFiles(dir, bad, "https://example.test/", () => {}, { fetch: fakeFetch({ "c.bin": "evil" }) }),
				/sha256/,
			);
			assert.equal(existsSync(join(dir, "c.bin.part")), false);
			assert.equal(existsSync(join(dir, "c.bin")), false);
			// A file of the wrong size is refused too.
			const short = [fakeFile("d.bin", "longer")];
			await assert.rejects(
				downloadFiles(dir, short, "https://example.test/", () => {}, { fetch: fakeFetch({ "d.bin": "x" }) }),
				/bytes/,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("tracks the download's state and removes the files", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vi-model-"));
		try {
			const files = [fakeFile("a.bin", "hello")];
			const changes: string[] = [];
			const download = new ModelDownload({
				dir,
				log: () => {},
				files,
				base: "https://example.test/",
				fetch: fakeFetch({ "a.bin": "hello" }),
				onChange: () => changes.push(download.state().status),
			});
			assert.equal(download.state().status, "missing");
			download.start();
			assert.equal(download.state().status, "downloading");
			await download.settled();
			assert.equal(download.state().status, "ready");
			assert.equal(changes.includes("ready"), true);
			await download.remove();
			assert.equal(download.state().status, "missing");
			assert.equal(existsSync(dir), false);
			// A failed download says why.
			const failing = new ModelDownload({
				dir,
				log: () => {},
				files,
				base: "https://example.test/",
				fetch: fakeFetch({}),
			});
			failing.start();
			await failing.settled();
			assert.equal(failing.state().status, "failed");
			assert.match(failing.state().problem, /404/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("skips files already present with the right size, and a failure gives way to ready files", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vi-model-"));
		try {
			const files = [fakeFile("a.bin", "hello")];
			writeFileSync(join(dir, "a.bin"), "hello");
			let fetches = 0;
			const doFetch = (async () => {
				fetches += 1;
				return new Response("hello");
			}) as unknown as typeof fetch;
			await downloadFiles(dir, files, "https://example.test/", () => {}, { fetch: doFetch });
			assert.equal(fetches, 0);
			const download = new ModelDownload({
				dir: join(dir, "b"),
				log: () => {},
				files,
				base: "https://example.test/",
				fetch: fakeFetch({}),
			});
			download.start();
			await download.settled();
			assert.equal(download.state().status, "failed");
			mkdirSync(join(dir, "b"), { recursive: true });
			writeFileSync(join(dir, "b", "a.bin"), "hello");
			assert.equal(download.state().status, "ready");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
