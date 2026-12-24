import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { AGENTS_HOME, agentsHomeSection, readAgentsHome } from "../agents-md.ts";

const HOME = "/home/tester";
const context = {} as Context;

/** An environment over an in-memory set of files, keyed by full path. */
function fakeEnv(files: Record<string, string>, id = "machine"): ExecutionEnv {
	return {
		id,
		cwd: "/",
		absolutePath: async (p: string) => ({ ok: true, value: p.replace(/^~/, HOME) }),
		joinPath: async (parts: readonly string[]) => ({ ok: true, value: path.posix.join(...parts) }),
		readTextFile: async (p: string) =>
			p in files ? { ok: true, value: files[p] } : { ok: false, error: new Error("not found") },
	} as unknown as ExecutionEnv;
}

const homeFile = (name: string) => `${HOME}/.agents/${name}`;

describe("readAgentsHome", () => {
	it("reads ~/.agents/AGENTS.md on the server's machine", async () => {
		const files = await readAgentsHome(fakeEnv({ [homeFile("AGENTS.md")]: "global rules" }), undefined, context);
		assert.deepEqual(files, [{ path: homeFile("AGENTS.md"), text: "global rules" }]);
	});

	it("prefers AGENTS.override.md and drops a byte-order mark", async () => {
		const files = await readAgentsHome(
			fakeEnv({ [homeFile("AGENTS.override.md")]: "\uFEFFoverride", [homeFile("AGENTS.md")]: "plain" }),
			undefined,
			context,
		);
		assert.deepEqual(files, [{ path: homeFile("AGENTS.override.md"), text: "override" }]);
	});

	it("reads the session machine's file too, and keeps an identical file once", async () => {
		const server = fakeEnv({ [homeFile("AGENTS.md")]: "same" }, "server");
		const same = fakeEnv({ [homeFile("AGENTS.md")]: "same" }, "device");
		const other = fakeEnv({ [homeFile("AGENTS.md")]: "other" }, "device");
		assert.equal((await readAgentsHome(server, same, context)).length, 1);
		assert.deepEqual(await readAgentsHome(server, other, context), [
			{ path: homeFile("AGENTS.md"), text: "same" },
			{ path: homeFile("AGENTS.md"), text: "other" },
		]);
	});

	it("skips an empty file and answers none without one", async () => {
		assert.deepEqual(await readAgentsHome(fakeEnv({ [homeFile("AGENTS.md")]: "" }), undefined, context), []);
		assert.deepEqual(await readAgentsHome(fakeEnv({}), undefined, context), []);
	});
});

describe("agentsHomeSection", () => {
	it("renders the file tagged as project_instructions", async () => {
		const render = agentsHomeSection(fakeEnv({ [homeFile("AGENTS.md")]: "global rules" })).render;
		const text = await render({ env: undefined } as never, context);
		assert.equal(
			text,
			`<project_instructions path="${homeFile("AGENTS.md")}">\nglobal rules\n</project_instructions>`,
		);
	});

	it("is left out when there is no file", async () => {
		const render = agentsHomeSection(fakeEnv({})).render;
		assert.equal(await render({ env: undefined } as never, context), undefined);
	});

	it("reads the folder it names", () => {
		assert.equal(AGENTS_HOME, "~/.agents");
	});
});
