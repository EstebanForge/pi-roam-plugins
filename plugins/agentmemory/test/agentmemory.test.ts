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
