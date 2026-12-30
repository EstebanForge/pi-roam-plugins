import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { isToolCallEventType, roamTools, sessionFolder, type ToolDefinition } from "../index.ts";

const context = { abortSignal: undefined } as never;
const api = { conversationId: 1 } as never;

function harnessWith(overrides: Record<string, unknown>) {
	return { value: { location: async () => ({ folder: "/work" }), env: async () => new NodeExecutionEnv({ cwd: "/work" }), ...overrides } } as never;
}

function textOf(result: unknown): string {
	const output = (result as { output?: readonly { text?: string }[] }).output ?? [];
	return output.map((item) => item.text ?? "").join("");
}

function definition(name: string, run: (ctx: unknown) => unknown): ToolDefinition {
	return {
		name,
		label: name,
		description: name,
		parameters: {},
		execute: async (_id, params, _signal, _update, ctx) => ({ content: [{ type: "text", text: String(run(ctx) ?? params.value) }] }),
	};
}

describe("session folder", () => {
	it("answers the folder and environment when the session works on this machine", async () => {
		const folder = await sessionFolder(harnessWith({}), 1 as never, context);
		assert.equal(folder.ok, true);
		if (folder.ok) assert.equal(folder.cwd, "/work");
	});

	it("names a remote session instead of using the server folder", async () => {
		const folder = await sessionFolder(harnessWith({ env: async () => ({ id: "remote", cwd: "/elsewhere" }) }), 1 as never, context);
		assert.deepEqual(folder, { ok: false, kind: "remote", reason: "this session works on another machine (/work)", remote: true });
	});

	it("catches a harness failure as a reason", async () => {
		const folder = await sessionFolder(
			harnessWith({
				location: async () => {
					throw new Error("boom");
				},
			}),
			1 as never,
			context,
		);
		assert.deepEqual(folder, { ok: false, kind: "error", reason: "boom", remote: false });
	});

	it("explains a missing harness, location or machine", async () => {
		assert.deepEqual(await sessionFolder(undefined, 1 as never, context), {
			ok: false,
			kind: "no-harness",
			reason: "no session machine is open yet",
			remote: false,
		});
		assert.deepEqual(await sessionFolder(harnessWith({ location: async () => undefined }), 1 as never, context), {
			ok: false,
			kind: "no-location",
			reason: "this session works on no machine",
			remote: false,
		});
		assert.deepEqual(await sessionFolder(harnessWith({ env: async () => undefined }), 1 as never, context), {
			ok: false,
			kind: "machine-unavailable",
			reason: "this session's machine is not available",
			remote: false,
		});
	});
});

describe("tool bridge", () => {
	it("maps a definition to a direct tool with its content and details", async () => {
		const [tool] = roamTools([
			{
				...definition("echo", () => "hello"),
				execute: async () => ({ content: [{ type: "text", text: "hello" }], details: { ok: true } }),
			},
		]);
		const result = await tool.execute({}, api, context);
		assert.deepEqual(result, { output: [{ type: "text", text: "hello" }], details: { ok: true } });
	});

	it("passes the prepared context to the definition", async () => {
		let seen: unknown;
		const [tool] = roamTools([definition("echo", (ctx) => ((seen = ctx), "done"))], {
			prepare: () => ({ ctx: { cwd: "/work", hasUI: true } }),
		});
		const result = await tool.execute({}, api, context);
		assert.equal(textOf(result), "done");
		assert.deepEqual(seen, { cwd: "/work", hasUI: true });
	});

	it("refuses the call before it runs when preparation fails", async () => {
		let ran = false;
		const [tool] = roamTools(
			[
				{
					...definition("echo", () => "hello"),
					execute: async () => {
						ran = true;
						return { content: [] };
					},
				},
			],
			{ prepare: () => ({ error: "plugin: refused here" }) },
		);
		const result = await tool.execute({}, api, context);
		assert.equal(textOf(result), "plugin: refused here");
		assert.equal(ran, false);
	});

	it("maps a successful result through the result hook", async () => {
		const [tool] = roamTools([definition("echo", () => "hello")], {
			result: (def, _args, result) => ({
				output: [...result.content, { type: "text", text: "url: https://example.test" }],
				details: { tool: def.name },
			}),
		});
		const result = await tool.execute({}, api, context);
		assert.match(textOf(result), /url: https:\/\/example\.test/);
		assert.deepEqual((result as { details?: unknown }).details, { tool: "echo" });
	});

	it("forwards the abort signal and omits absent details", async () => {
		let seen: AbortSignal | undefined;
		const controller = new AbortController();
		const [tool] = roamTools([
			{
				...definition("echo", () => "hello"),
				execute: async (_id, _params, signal) => {
					seen = signal;
					return { content: [{ type: "text", text: "hello" }] };
				},
			},
		]);
		const result = await tool.execute({}, api, { abortSignal: controller.signal } as never);
		assert.equal(seen, controller.signal);
		assert.deepEqual(result, { output: [{ type: "text", text: "hello" }] });
	});

	it("guards tool-call events by name", () => {
		assert.equal(isToolCallEventType("read", { toolName: "read" }), true);
		assert.equal(isToolCallEventType("read", { toolName: "write" }), false);
		assert.equal(isToolCallEventType("read", null), false);
	});
});
