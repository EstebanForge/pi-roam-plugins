import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { zendeskTools } from "../tools.ts";

const tools = new Map(zendeskTools().map((tool) => [tool.name, tool]));
const context = { abortSignal: undefined } as never;
const api = {} as never;

function textOf(result: unknown): string {
	const output = (result as { output?: readonly { text?: string }[] }).output ?? [];
	return output.map((item) => item.text ?? "").join("");
}

const saved = {
	ZENDESK_SUBDOMAIN: process.env.ZENDESK_SUBDOMAIN,
	ZENDESK_CLIENT_ID: process.env.ZENDESK_CLIENT_ID,
	ZENDESK_CLIENT_SECRET: process.env.ZENDESK_CLIENT_SECRET,
};

afterEach(() => {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

describe("zendesk tools", () => {
	it("registers the seven read tools", () => {
		assert.deepEqual([...tools.keys()].sort(), [
			"zendesk_download_attachment",
			"zendesk_get_comments",
			"zendesk_get_organization",
			"zendesk_get_ticket",
			"zendesk_get_user",
			"zendesk_get_view",
			"zendesk_search",
		]);
	});

	it("explains missing credentials", async () => {
		delete process.env.ZENDESK_SUBDOMAIN;
		delete process.env.ZENDESK_CLIENT_ID;
		delete process.env.ZENDESK_CLIENT_SECRET;
		const result = await tools.get("zendesk_get_ticket")?.execute({ ticket: "42" }, api, context);
		assert.match(textOf(result), /ZENDESK_SUBDOMAIN/);
	});
});
