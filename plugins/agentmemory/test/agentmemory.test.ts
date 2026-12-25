import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyHealth, formatSearchResults, getText } from "../lib/client.ts";
import { isLoopbackHost } from "../lib/server.ts";
import { usesPlaintextBearerAuth } from "../lib/security.ts";
import { RECALL_PREFIX, recallBlock } from "../hooks.ts";

describe("agentmemory", () => {
	it("classifies health responses", () => {
		assert.equal(classifyHealth(null), "unhealthy");
		assert.equal(classifyHealth({ status: "healthy" }), "healthy");
		assert.equal(classifyHealth({ health: { status: "degraded" } }), "degraded");
		assert.equal(classifyHealth({ status: "critical" }), "degraded");
		assert.equal(classifyHealth({ status: "unhealthy" }), "unhealthy");
		assert.equal(classifyHealth({ status: "starting" }), "unknown");
	});

	it("extracts text from message content and formats search hits", () => {
		assert.equal(getText("plain"), "plain");
		assert.equal(getText([{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }]), "a\nb");
		assert.equal(getText(42), "");
		const formatted = formatSearchResults([
			{ observation: { title: "T", narrative: "N", type: "fact" }, combinedScore: 0.5 },
			{ title: "", narrative: "", type: "" },
		]);
		assert.ok(formatted.includes("- T (fact) [score=0.500]: N"));
		assert.ok(formatted.includes("- Memory 2 (memory)"));
		assert.equal(formatSearchResults([]), "No relevant memories found.");
		const many = Array.from({ length: 10 }, (_, i) => ({ title: `M${i}`, narrative: "", type: "fact" }));
		assert.equal(formatSearchResults(many, 10).split("\n").length, 10);
		assert.equal(formatSearchResults(many, 3).split("\n").length, 3);
	});

	it("detects loopback hosts and plaintext bearer auth", () => {
		assert.equal(isLoopbackHost("http://localhost:3111"), true);
		assert.equal(isLoopbackHost("http://127.0.0.1:3111"), true);
		assert.equal(isLoopbackHost("http://[::1]:3111"), true);
		assert.equal(isLoopbackHost("http://10.0.0.5:3111"), false);
		assert.equal(isLoopbackHost("not a url"), false);
		assert.equal(usesPlaintextBearerAuth("http://localhost:3111", "s"), false);
		assert.equal(usesPlaintextBearerAuth("http://10.0.0.5:3111", "s"), true);
		assert.equal(usesPlaintextBearerAuth("https://memory.example.com", "s"), false);
		assert.equal(usesPlaintextBearerAuth("http://10.0.0.5:3111", undefined), false);
	});

	it("returns no recall block when the server is unreachable", async () => {
		const previous = process.env.AGENTMEMORY_URL;
		process.env.AGENTMEMORY_URL = "http://127.0.0.1:9";
		try {
			assert.equal(await recallBlock("anything", 5), undefined);
		} finally {
			if (previous === undefined) delete process.env.AGENTMEMORY_URL;
			else process.env.AGENTMEMORY_URL = previous;
		}
		assert.equal(RECALL_PREFIX.startsWith("Relevant long-term memory"), true);
	});
});

describe("agentmemory recall hook", () => {
	it("inserts the recall block after the user message and reuses it on tool-result requests", async () => {
		const { agentMemoryHooks, RECALL_PREFIX } = await import("../hooks.ts");
		const originalFetch = globalThis.fetch;
		let calls = 0;
		globalThis.fetch = (async (url: string | URL) => {
			if (String(url).includes("/agentmemory/search")) {
				calls++;
				return new Response(JSON.stringify({ results: [{ title: "T", narrative: "N", type: "fact" }] }), { status: 200, headers: { "content-type": "application/json" } });
			}
			return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
		}) as typeof fetch;
		try {
			const settings = { autostart: false, npxFallback: false, autoRecall: true, recallLimit: 5, observe: false };
			const hook = agentMemoryHooks(settings, { value: undefined })[0] as { handlers: { beforeRequest: (request: unknown, api: unknown, context: unknown) => Promise<{ messages?: Array<{ role: string; content: string }> } | undefined> } };
			const api = { conversationId: "conv-1" };
			const user = { role: "user", content: "where is the plugin monorepo?" };
			const first = await hook.handlers.beforeRequest({ messages: [user] }, api, {});
			assert.equal(calls, 1);
			assert.equal(first?.messages?.length, 2);
			assert.equal(first?.messages?.[0]?.role, "user");
			assert.ok(String(first?.messages?.[0]?.content).startsWith(RECALL_PREFIX));
			assert.equal(first?.messages?.[1]?.content, "where is the plugin monorepo?");
			// A later request of the same run (ending in a tool result) reuses the cached block without another search.
			const second = await hook.handlers.beforeRequest({ messages: [user, { role: "assistant", content: "..." }, { role: "toolResult", content: "x" }] }, api, {});
			assert.equal(calls, 1);
			assert.equal(second?.messages?.length, 4);
			assert.ok(String(second?.messages?.[0]?.content).startsWith(RECALL_PREFIX));
			assert.equal(second?.messages?.[1]?.content, "where is the plugin monorepo?");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
