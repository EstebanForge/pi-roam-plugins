import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { downloadOf, executableName, fetchExecutable } from "../lib/executables.ts";

describe("the bundled speech server binary", () => {
	it("names the binary for each system and arch", () => {
		assert.equal(executableName("linux", "x64"), "pi-speech-linux-x64");
		assert.equal(executableName("linux", "arm64"), "pi-speech-linux-arm64");
		assert.equal(executableName("darwin", "arm64"), "pi-speech-darwin-arm64");
		assert.equal(executableName("win32", "x64"), "pi-speech-windows-x64.exe");
		assert.equal(executableName("sunos", "x64"), undefined);
		assert.equal(executableName("linux", "ia32"), undefined);
	});

	it("pins the linux binary by size and sha256", () => {
		const pinned = downloadOf("pi-speech-linux-x64");
		assert.ok(pinned !== undefined);
		assert.match(pinned.sha256, /^[0-9a-f]{64}$/);
		assert.ok(pinned.size > 1_000_000);
		assert.equal(
			downloadOf("pi-speech-darwin-arm64") === undefined ||
				/^[0-9a-f]{64}$/.test(downloadOf("pi-speech-darwin-arm64")!.sha256),
			true,
		);
	});

	it("fetches a binary, checks it, and skips a second fetch of the same file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vi-bin-"));
		try {
			const bytes = Buffer.from("#!/bin/sh\necho hi\n");
			const source = {
				url: "https://example.test/bin",
				size: bytes.byteLength,
				sha256: createHash("sha256").update(bytes).digest("hex"),
			};
			let fetches = 0;
			const doFetch = (async () => {
				fetches += 1;
				return new Response(bytes);
			}) as unknown as typeof fetch;
			const target = join(dir, "bin", "pi-speech-test");
			assert.equal(await fetchExecutable(source, target, doFetch), true);
			assert.equal(statSync(target).size, bytes.byteLength);
			assert.equal(await fetchExecutable(source, target, doFetch), true);
			assert.equal(fetches, 1);
			// A wrong hash is refused and nothing is kept.
			const bad = join(dir, "bin", "bad");
			assert.equal(await fetchExecutable({ ...source, sha256: "0".repeat(64) }, bad, doFetch), false);
			assert.equal(existsSync(bad), false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("fetches the shared libraries beside the binary and shares one fetch between concurrent callers", async () => {
		const dir = mkdtempSync(join(tmpdir(), "vi-bin-"));
		try {
			const bytes = Buffer.from("binary");
			const lib = Buffer.from("library");
			const source = {
				url: "https://example.test/bin/pi-speech-test",
				size: bytes.byteLength,
				sha256: createHash("sha256").update(bytes).digest("hex"),
				files: [
					{ name: "libtest.so", size: lib.byteLength, sha256: createHash("sha256").update(lib).digest("hex") },
				],
			};
			let fetches = 0;
			const doFetch = (async (url: string) => {
				fetches += 1;
				await new Promise((resolve) => setTimeout(resolve, 10));
				return new Response(String(url).endsWith(".so") ? lib : bytes);
			}) as unknown as typeof fetch;
			const target = join(dir, "bin", "pi-speech-test");
			const [a, b] = await Promise.all([
				fetchExecutable(source, target, doFetch),
				fetchExecutable(source, target, doFetch),
			]);
			assert.equal(a && b, true);
			assert.equal(fetches, 2);
			assert.equal(statSync(join(dir, "bin", "libtest.so")).size, lib.byteLength);
			assert.equal(await fetchExecutable(source, target, doFetch), true);
			assert.equal(fetches, 2);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
