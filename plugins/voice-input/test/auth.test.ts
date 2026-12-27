import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { authHeaders } from "../lib/auth.ts";

const globals = globalThis as { localStorage?: unknown };
const saved = globals.localStorage;

afterEach(() => {
	if (saved === undefined) delete globals.localStorage;
	else globals.localStorage = saved;
});

function storage(token: string | null) {
	globals.localStorage = { getItem: (key: string) => (key === SIGN_IN_STORAGE ? token : null) };
}

describe("page auth header", () => {
	it("sends the kept sign-in token as a bearer", () => {
		storage("sekret-token");
		assert.deepEqual(authHeaders(), { Authorization: "Bearer sekret-token" });
	});

	it("sends nothing without a token or a storage", () => {
		storage(null);
		assert.deepEqual(authHeaders(), {});
		storage("");
		assert.deepEqual(authHeaders(), {});
		delete globals.localStorage;
		assert.deepEqual(authHeaders(), {});
	});
});
