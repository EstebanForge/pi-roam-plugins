import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeRewriteDecision } from "../lib/command-rewriter.ts";
import { DEFAULT_RTK_INTEGRATION_CONFIG } from "../lib/types.ts";
import { compactResultOutput, rewriteBashArguments } from "../hooks.ts";

describe("rtk-optimizer hooks", () => {
	it("skips commands that already call rtk and empty commands", async () => {
		const config = structuredClone(DEFAULT_RTK_INTEGRATION_CONFIG);
		assert.equal((await computeRewriteDecision("", config)).reason, "empty");
		assert.equal((await computeRewriteDecision("rtk git status", config)).reason, "already_rtk");
		assert.equal((await computeRewriteDecision("FOO=1 rtk ls", config)).reason, "already_rtk");
	});

	it("rewrites only bash commands and leaves other tools alone", async () => {
		const runtime = { status: async () => ({ rtkAvailable: true }) };
		assert.equal(await rewriteBashArguments(runtime, "read", { path: "x" }), undefined);
		assert.equal(await rewriteBashArguments(runtime, "bash", { command: "" }), undefined);
	});

	it("compacts bash output and leaves write tools alone", () => {
		const ansi = "\u001b[31merror\u001b[0m plain text that should lose its escape codes";
		const output = [{ type: "text" as const, text: ansi }];
		const compacted = compactResultOutput("bash", { command: "echo" }, output);
		assert.ok(compacted !== undefined);
		assert.equal((compacted[0] as { text: string }).text.includes("\u001b["), false);
		assert.equal(compactResultOutput("write", { path: "x" }, output), undefined);
		assert.equal(compactResultOutput("edit", { path: "x" }, output), undefined);
	});
});

describe("rtk-optimizer hooks", () => {
	it("skips the rewrite off the server machine and leaves nested results uncompacted", async () => {
		const { rtkHooks } = await import("../hooks.ts");
		const runtime = { status: async () => ({ rtkAvailable: true }) };
		const offServer = rtkHooks(runtime, async () => false)[0] as { handlers: Record<string, (...args: unknown[]) => Promise<unknown>> };
		const api = { conversationId: "c1" };
		const context = {};
		const rewrite = await offServer.handlers.beforeTool?.({ name: "bash", arguments: { command: "git status" } }, api, context);
		assert.equal(rewrite, undefined);
		const nested = await offServer.handlers.afterTool?.(
			{ name: "bash", arguments: { command: "echo" }, parent: { taskId: "t", callId: "outer" } },
			{ output: [{ type: "text", text: "\u001b[31mred\u001b[0m" }] },
			api,
			context,
		);
		assert.equal(nested, undefined);
	});
});
