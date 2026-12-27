import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { _resetAuthCache, getZendeskAccessToken, withZendeskAuth } from "../lib/auth.ts";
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

describe("zendesk auth token lifecycle", () => {
	const originalFetch = globalThis.fetch;

	function setCreds() {
		process.env.ZENDESK_SUBDOMAIN = "acme";
		process.env.ZENDESK_CLIENT_ID = "id";
		process.env.ZENDESK_CLIENT_SECRET = "secret";
	}

	function tokenResponse(token: string, expiresIn?: number): Response {
		return new Response(JSON.stringify({ access_token: token, ...(expiresIn === undefined ? {} : { expires_in: expiresIn }) }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}

	afterEach(() => {
		globalThis.fetch = originalFetch;
		_resetAuthCache();
	});

	it("caches the token for the lifetime the token response reports", async () => {
		setCreds();
		let mints = 0;
		globalThis.fetch = (async () => {
			mints++;
			return tokenResponse(`t${mints}`, 30);
		}) as typeof fetch;
		// expires_in 30s is inside the 60s expiry margin: the cached token is already due, so each call mints.
		assert.equal(await getZendeskAccessToken(), "t1");
		assert.equal(await getZendeskAccessToken(), "t2");
		assert.equal(mints, 2);

		_resetAuthCache();
		mints = 0;
		globalThis.fetch = (async () => {
			mints++;
			return tokenResponse(`t${mints}`, 1800);
		}) as typeof fetch;
		assert.equal(await getZendeskAccessToken(), "t1");
		assert.equal(await getZendeskAccessToken(), "t1");
		assert.equal(mints, 1);
	});

	it("retries once with a fresh token on a 401 invalid_token", async () => {
		setCreds();
		let mints = 0;
		let sends = 0;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/oauth/tokens")) {
				mints++;
				return tokenResponse(`t${mints}`, 1800);
			}
			sends++;
			if (sends === 1) {
				return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
			}
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;
		const tokens: string[] = [];
		const response = await withZendeskAuth(async (token) => {
			tokens.push(token);
			return fetch("https://acme.zendesk.com/api/v2/tickets.json", { headers: { Authorization: `Bearer ${token}` } });
		});
		assert.equal(response.status, 200);
		assert.deepEqual(tokens, ["t1", "t2"]);
		assert.equal(mints, 2);
	});

	it("returns a non-invalid_token 401 unchanged and does not re-mint", async () => {
		setCreds();
		let mints = 0;
		globalThis.fetch = (async () => {
			mints++;
			return tokenResponse("t1", 1800);
		}) as typeof fetch;
		const response = await withZendeskAuth(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }));
		assert.equal(response.status, 401);
		assert.equal(await response.text(), JSON.stringify({ error: "unauthorized" }));
		assert.equal(mints, 1);
	});

	it("returns the second 401 after a re-mint instead of looping", async () => {
		setCreds();
		let mints = 0;
		let sends = 0;
		globalThis.fetch = (async () => {
			mints++;
			return tokenResponse(`t${mints}`, 1800);
		}) as typeof fetch;
		const response = await withZendeskAuth(async () => {
			sends++;
			return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
		});
		assert.equal(response.status, 401);
		assert.equal(sends, 2);
		assert.equal(mints, 2);
	});
});
