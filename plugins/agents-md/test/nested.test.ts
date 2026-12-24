import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	formatDirectoryContext,
	injectNestedAgents,
	MAX_BYTES_PER_FILE,
	MAX_BYTES_PER_READ,
	NestedCache,
	truncateBytes,
} from "../nested.ts";

const context = {} as Context;
const ROOT = "/repo";

type FakeOptions = {
	readonly root?: string;
	/** Real paths for paths that are symlinks. */
	readonly canonical?: Record<string, string>;
	/** Paths whose read fails. */
	readonly unreadable?: readonly string[];
};

/** An environment over an in-memory set of files, keyed by full path. */
function fakeEnv(files: Record<string, string>, options: FakeOptions = {}): ExecutionEnv {
	const root = options.root ?? ROOT;
	const resolve = (p: string) => (path.posix.isAbsolute(p) ? path.posix.normalize(p) : path.posix.resolve(root, p));
	const env = {
		id: "machine",
		cwd: root,
		absolutePath: async (p: string) => ({ ok: true, value: resolve(p) }),
		joinPath: async (parts: readonly string[]) => ({ ok: true, value: path.posix.join(...parts) }),
		canonicalPath: async (p: string) => {
			const absolute = resolve(p);
			return { ok: true, value: options.canonical?.[absolute] ?? absolute };
		},
		exists: async (p: string) => ({ ok: true, value: resolve(p) in files }),
		readTextFile: async (p: string) => {
			const absolute = resolve(p);
			if (options.unreadable?.includes(absolute) === true) return { ok: false, error: new Error("denied") };
			return absolute in files ? { ok: true, value: files[absolute] } : { ok: false, error: new Error("not found") };
		},
	};
	return env as unknown as ExecutionEnv;
}

async function inject(
	env: ExecutionEnv,
	filePath: string,
	cache = new NestedCache(),
	sessionKey = "conversation",
	config?: Parameters<typeof injectNestedAgents>[0]["config"],
) {
	return injectNestedAgents({ env, filePath, rootDir: env.cwd, cache, sessionKey, context, config });
}

describe("injectNestedAgents", () => {
	it("injects nested AGENTS.md files outermost first and skips the working folder's own", async () => {
		const env = fakeEnv({
			[`${ROOT}/AGENTS.md`]: "root rules",
			[`${ROOT}/src/AGENTS.md`]: "src rules",
			[`${ROOT}/src/components/AGENTS.md`]: "components rules",
			[`${ROOT}/src/components/Button.tsx`]: "button",
		});
		const result = await inject(env, "src/components/Button.tsx");
		assert.deepEqual(
			result.injectedFiles.map((file) => file.absolutePath),
			[`${ROOT}/src/AGENTS.md`, `${ROOT}/src/components/AGENTS.md`],
		);
		assert.equal(
			result.injectedText,
			`\n\n[Directory Context: ${ROOT}/src/AGENTS.md]\nsrc rules` +
				`\n\n[Directory Context: ${ROOT}/src/components/AGENTS.md]\ncomponents rules`,
		);
	});

	it("resolves a relative path against the working folder", async () => {
		const env = fakeEnv({ [`${ROOT}/src/AGENTS.md`]: "src rules", [`${ROOT}/src/a.ts`]: "a" });
		const result = await inject(env, "./src/a.ts");
		assert.equal(result.injectedText, `\n\n[Directory Context: ${ROOT}/src/AGENTS.md]\nsrc rules`);
	});

	it("injects each folder once per conversation and again after the cache is cleared", async () => {
		const files = { [`${ROOT}/src/AGENTS.md`]: "src rules", [`${ROOT}/src/a.ts`]: "a", [`${ROOT}/src/b.ts`]: "b" };
		const cache = new NestedCache();
		const env = fakeEnv(files);
		assert.notEqual((await inject(env, "src/a.ts", cache, "c1")).injectedText, "");
		assert.equal((await inject(env, "src/b.ts", cache, "c1")).injectedText, "");
		assert.notEqual((await inject(env, "src/b.ts", cache, "c2")).injectedText, "");
		cache.clear("c1");
		assert.notEqual((await inject(env, "src/b.ts", cache, "c1")).injectedText, "");
	});

	it("does not inject the AGENTS.md file the agent read, but does inject its ancestors", async () => {
		const env = fakeEnv({
			[`${ROOT}/src/AGENTS.md`]: "src rules",
			[`${ROOT}/src/components/AGENTS.md`]: "components rules",
		});
		const result = await inject(env, "src/components/AGENTS.md");
		assert.deepEqual(
			result.injectedFiles.map((file) => file.absolutePath),
			[`${ROOT}/src/AGENTS.md`],
		);
	});

	it("ignores files outside the working folder, including sibling folders with a shared name prefix", async () => {
		const env = fakeEnv(
			{ "/etc/AGENTS.md": "etc", "/repo-evil/src/AGENTS.md": "evil", "/repo-evil/src/a.ts": "a" },
			{ canonical: { [`${ROOT}/escape/a.ts`]: "/etc/a.ts" } },
		);
		assert.equal((await inject(env, "/etc/passwd")).injectedText, "");
		assert.equal((await inject(env, "/repo-evil/src/a.ts")).injectedText, "");
		assert.equal((await inject(env, "escape/a.ts")).injectedText, "");
	});

	it("ignores a file in the working folder's top level", async () => {
		const env = fakeEnv({ [`${ROOT}/AGENTS.md`]: "root", [`${ROOT}/a.ts`]: "a" });
		assert.equal((await inject(env, "a.ts")).injectedText, "");
	});

	it("truncates a large file with the notice, without splitting a code point", async () => {
		const big = "a".repeat(MAX_BYTES_PER_FILE + 100);
		const env = fakeEnv({ [`${ROOT}/src/AGENTS.md`]: big, [`${ROOT}/src/a.ts`]: "a" });
		const result = await inject(env, "src/a.ts");
		assert.equal(result.injectedFiles[0]?.truncated, true);
		assert.equal(result.injectedFiles[0]?.injectedBytes, MAX_BYTES_PER_FILE);
		assert.match(result.injectedText, /\[Note: Content was truncated to save context window space/);

		// A 4-byte character straddling the cap is dropped whole, not cut into replacement characters.
		const emoji = truncateBytes(`ab${"😀".repeat(10)}`, 5);
		assert.equal(emoji.truncated, true);
		assert.equal(emoji.result, "ab");
	});

	it("keeps the total injected bytes within the read budget", async () => {
		const file = "x".repeat(MAX_BYTES_PER_FILE);
		const env = fakeEnv({
			[`${ROOT}/a/AGENTS.md`]: file,
			[`${ROOT}/a/b/AGENTS.md`]: file,
			[`${ROOT}/a/b/c/AGENTS.md`]: file,
			[`${ROOT}/a/b/c/d/AGENTS.md`]: file,
			[`${ROOT}/a/b/c/d/e/AGENTS.md`]: file,
			[`${ROOT}/a/b/c/d/e/file.ts`]: "x",
		});
		const result = await inject(env, "a/b/c/d/e/file.ts");
		const total = result.injectedFiles.reduce((sum, info) => sum + info.injectedBytes, 0);
		assert.equal(total, MAX_BYTES_PER_READ);
		assert.equal(result.injectedFiles.length, 4);
	});

	it("skips an unreadable file, records the error, and leaves it for a later read", async () => {
		const env = fakeEnv(
			{ [`${ROOT}/src/AGENTS.md`]: "src rules", [`${ROOT}/src/a.ts`]: "a" },
			{ unreadable: [`${ROOT}/src/AGENTS.md`] },
		);
		const cache = new NestedCache();
		const result = await inject(env, "src/a.ts", cache);
		assert.equal(result.injectedText, "");
		assert.equal(result.errors.length, 1);
		assert.equal(cache.has("conversation", `${ROOT}/src`), false);
	});
});

describe("formatDirectoryContext", () => {
	it("uses the pi extension's block format", () => {
		assert.equal(
			formatDirectoryContext({ absolutePath: "/repo/src/AGENTS.md", content: "rules", truncated: false }),
			"\n\n[Directory Context: /repo/src/AGENTS.md]\nrules",
		);
	});
});
