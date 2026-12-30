import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import { _resetAuthCache } from "../lib/auth.ts";
import { applyEdit, approved, decisionOf, questionFor } from "../gate.ts";
import { slackTools } from "../tools.ts";

const tools = new Map(slackTools().map((tool) => [tool.name, tool]));
const context = { abortSignal: undefined } as never;
const api = {} as never;

function textOf(result: { output?: readonly { type: string; text?: string }[] }): string {
	return (result.output ?? []).map((item) => item.text ?? "").join("");
}

type FetchCall = { url: string; body?: string };

function stubFetch(response: unknown, calls: FetchCall[] = []): () => void {
	const original = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({ url: String(input), body: typeof init?.body === "string" ? init.body : undefined });
		return new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } });
	}) as typeof fetch;
	return () => {
		globalThis.fetch = original;
	};
}

const savedToken = process.env.SLACK_USER_TOKEN;

afterEach(() => {
	_resetAuthCache();
	if (savedToken === undefined) delete process.env.SLACK_USER_TOKEN;
	else process.env.SLACK_USER_TOKEN = savedToken;
});

describe("slack tools", () => {
	it("lists the conversations the user is in", async () => {
		process.env.SLACK_USER_TOKEN = "xoxp-test";
		const calls: FetchCall[] = [];
		const restore = stubFetch(
			{
				ok: true,
				channels: [{ id: "C123", name: "general", is_channel: true, is_im: false, is_private: false }],
			},
			calls,
		);
		try {
			const result = await tools.get("slack_list_channels")?.execute({}, api, context);
			const text = textOf(result as never);
			assert.match(text, /C123/);
			assert.match(calls[0]?.url ?? "", /users\.conversations/);
		} finally {
			restore();
		}
	});

	it("asks a person about the write tools, not the read tools", () => {
		assert.equal(questionFor("slack_list_channels", {}), undefined);
		const ask = questionFor("slack_post_message", { channel: "C123", text: "hello" });
		assert.match(ask?.title ?? "", /Send message to C123/);
		assert.match(ask?.draft ?? "", /hello/);
		assert.deepEqual(applyEdit({ channel: "C123", text: "hello" }, "hello, edited"), { channel: "C123", text: "hello, edited" });
		assert.equal(decisionOf({ status: "resolved", result: { allow: true, text: "edited" } }).text, "edited");
		assert.match(questionFor("slack_delete_message", { channel: "C123", ts: "1.2" })?.title ?? "", /Delete message 1\.2/);
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
		assert.equal(approved({ status: "expired" }), false);
	});

	it("posts the message", async () => {
		process.env.SLACK_USER_TOKEN = "xoxp-test";
		const calls: FetchCall[] = [];
		const restore = stubFetch({ ok: true, channel: "C123", ts: "1700.0001" }, calls);
		try {
			const result = await tools.get("slack_post_message")?.execute(
				{ channel: "C123", text: "hello" },
				api,
				context,
			);
			assert.match(textOf(result as never), /message sent to C123 \(ts: 1700\.0001\)/);
			assert.match(calls[0]?.url ?? "", /chat\.postMessage/);
			assert.match(calls[0]?.body ?? "", /"text":"hello"/);
		} finally {
			restore();
		}
	});

	it("explains a missing token", async () => {
		delete process.env.SLACK_USER_TOKEN;
		_resetAuthCache();
		const result = await tools.get("slack_list_channels")?.execute({}, api, context);
		assert.match(textOf(result as never), /SLACK_USER_TOKEN env var is not set/);
	});
});

describe("slack remote session", () => {
	const remote = {
		value: {
			location: async () => ({ folder: "/work" }),
			env: async () => ({ id: "remote", cwd: "/elsewhere" }),
		},
	} as never;
	const remoteTools = new Map(slackTools(remote).map((tool) => [tool.name, tool]));
	const remoteApi = { conversationId: 1 } as never;

	it("refuses a path tool on another machine but still runs an API tool", async () => {
		const refused = await remoteTools.get("slack_post_message")?.execute(
			{ channel: "C1", text: "hi", images: ["shot.png"] },
			remoteApi,
			context,
		);
		assert.match(textOf(refused as never), /another machine/);
		delete process.env.SLACK_USER_TOKEN;
		_resetAuthCache();
		const apiCall = await remoteTools.get("slack_list_channels")?.execute({}, remoteApi, context);
		assert.match(textOf(apiCall as never), /SLACK_USER_TOKEN/);
	});
});

describe("slack approval question", () => {
	it("shows the Block Kit blocks and absolute image paths on the card", async () => {
		const { questionFor, MAX_SUMMARY_CHARS } = await import("../gate.ts");
		const blocks = JSON.stringify([{ type: "section", text: { type: "mrkdwn", text: "*hi*" } }]);
		const question = questionFor("slack_post_message", { channel: "C1", text: "fallback", blocks, images: ["shot.png"] }, "/work/session");
		assert.ok(question?.summary.includes(`blocks:\n${blocks}`));
		assert.ok(question?.summary.includes("/work/session/shot.png"));
		assert.equal(MAX_SUMMARY_CHARS, 20_000);
	});
});

describe("slack gate drafts with blocks", () => {
	it("leaves the draft read-only when blocks carry the visible message", async () => {
		const { questionFor } = await import("../gate.ts");
		const withBlocks = questionFor("slack_post_message", { channel: "C1", text: "fallback", blocks: [{ type: "section" }] });
		assert.equal(withBlocks?.draft, undefined);
		assert.equal(withBlocks?.field, undefined);
		const withoutBlocks = questionFor("slack_post_message", { channel: "C1", text: "hello" });
		assert.equal(withoutBlocks?.draft, "hello");
		const updateWithBlocks = questionFor("slack_update_message", { channel: "C1", ts: "1.2", text: "fallback", blocks: [{ type: "section" }] });
		assert.equal(updateWithBlocks?.draft, undefined);
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
