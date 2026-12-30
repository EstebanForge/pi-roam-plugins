import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import { _resetAuthCache } from "../lib/auth.ts";
import { applyEdit, approved, decisionOf, questionFor } from "../gate.ts";
import { asanaTools } from "../tools.ts";

const tools = new Map(asanaTools().map((tool) => [tool.name, tool]));
const context = { abortSignal: undefined } as never;
const api = {} as never;

function textOf(result: unknown): string {
	const output = (result as { output?: readonly { text?: string }[] }).output ?? [];
	return output.map((item) => item.text ?? "").join("");
}

const saved = process.env.ASANA_ACCESS_TOKEN;
afterEach(() => {
	_resetAuthCache();
	if (saved === undefined) delete process.env.ASANA_ACCESS_TOKEN;
	else process.env.ASANA_ACCESS_TOKEN = saved;
});

describe("asana tools", () => {
	it("registers the twenty tools", () => {
		assert.equal(tools.size, 20);
		assert.ok(tools.has("asana_add_comment"));
		assert.ok(tools.has("asana_get_projects"));
	});

	it("asks a person about the write tools, not the read tools", () => {
		assert.equal(questionFor("asana_get_me", {}), undefined);
		assert.equal(questionFor("asana_add_comment", { task_gid: "1", text: "hi" })?.title, "Comment on task 1");
		assert.equal(questionFor("asana_add_comment", { task_gid: "1", text: "hi" })?.draft, "hi");
		assert.deepEqual(applyEdit({ task_gid: "1", text: "hi" }, "edited"), { task_gid: "1", text: "edited" });
		assert.equal(decisionOf({ status: "resolved", result: { allow: true, text: "edited" } }).text, "edited");
		assert.equal(questionFor("asana_create_tasks", { tasks: [{}, {}] })?.title, "Create 2 tasks");
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
	});

	it("explains a missing token", async () => {
		delete process.env.ASANA_ACCESS_TOKEN;
		_resetAuthCache();
		const result = await tools.get("asana_get_me")?.execute({}, api, context);
		assert.match(textOf(result), /ASANA_ACCESS_TOKEN/);
	});
});

describe("asana remote session", () => {
	const remote = {
		value: {
			location: async () => ({ folder: "/work" }),
			env: async () => ({ id: "remote", cwd: "/elsewhere" }),
		},
	} as never;
	const remoteTools = new Map(asanaTools(remote).map((tool) => [tool.name, tool]));
	const remoteApi = { conversationId: 1 } as never;

	it("refuses a path tool on another machine but still runs an API tool", async () => {
		const refused = await remoteTools.get("asana_add_comment")?.execute({ task_gid: "1", text: "hi" }, remoteApi, context);
		assert.match(textOf(refused), /another machine/);
		delete process.env.ASANA_ACCESS_TOKEN;
		_resetAuthCache();
		const apiCall = await remoteTools.get("asana_get_me")?.execute({}, remoteApi, context);
		assert.match(textOf(apiCall), /ASANA_ACCESS_TOKEN/);
	});
});

describe("asana approval question", () => {
	it("lists absolute image paths and keeps the whole summary for the gate to size-check", async () => {
		const { questionFor } = await import("../gate.ts");
		const question = questionFor("asana_add_comment", { task_gid: "1", text: "hi", images: ["a.png"] }, "/work/session");
		assert.ok(question?.summary.includes("/work/session/a.png"));
		const big = questionFor("asana_create_tasks", { tasks: [{ name: "x".repeat(25_000) }] }, "/work");
		assert.ok((big?.summary.length ?? 0) > 20_000);
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
