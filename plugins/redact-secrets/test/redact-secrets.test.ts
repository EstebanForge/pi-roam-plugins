import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONFIG } from "../lib/config.js";
import { blockToolCall, isWriteTool, makeRedactor, redactToolResult, redactUserMessage } from "../hooks.ts";

const config = { ...DEFAULT_CONFIG };

describe("redact-all", () => {
	it("redacts vendor tokens and connection strings in tool output", () => {
		const redactor = makeRedactor(config);
		const token = "ghp_" + "A".repeat(36);
		const tokenOut = redactToolResult(redactor, "bash", { command: "env" }, [
			{ type: "text" as const, text: `token ${token} here` },
		]);
		const tokenText = (tokenOut?.[0] as { text: string }).text;
		assert.ok(!tokenText.includes(token));
		assert.match(tokenText, /\[REDACTED:GitHub Token\]/);
		const connOut = redactToolResult(redactor, "bash", { command: "env" }, [
			{ type: "text" as const, text: "connect postgres://user:secret@host/db now" },
		]);
		const connText = (connOut?.[0] as { text: string }).text;
		assert.ok(!connText.includes("user:secret@"));
		assert.match(connText, /\[REDACTED:Password\]/);
	});

	it("redacts PEM private keys", () => {
		const redactor = makeRedactor(config);
		const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234567890abcdef\n-----END RSA PRIVATE KEY-----";
		const redacted = redactToolResult(redactor, "read", { path: "key.pem" }, [{ type: "text" as const, text: pem }]);
		const text = (redacted?.[0] as { text: string }).text;
		assert.ok(!text.includes("MIIEowIBAAKCAQEA"));
		assert.match(text, /\[REDACTED:/);
	});

	it("leaves write tools and clean output alone", () => {
		const redactor = makeRedactor(config);
		const token = "ghp_" + "A".repeat(36);
		const output = [{ type: "text" as const, text: token }];
		assert.equal(redactToolResult(redactor, "write", { path: "a.txt" }, output), output);
		const clean = [{ type: "text" as const, text: "nothing secret here" }];
		assert.equal(redactToolResult(redactor, "bash", { command: "ls" }, clean), clean);
		assert.equal(isWriteTool("mcp__github__write_file"), true);
		assert.equal(isWriteTool("bash"), false);
	});

	it("redacts user messages", () => {
		const redactor = makeRedactor(config);
		const token = "ghp_" + "B".repeat(36);
		const message = { role: "user" as const, content: `my token is ${token}`, timestamp: 0 };
		const redacted = redactUserMessage(redactor, message);
		assert.ok(typeof redacted.content === "string" && !redacted.content.includes(token));
	});

	it("blocks only when blockMode is on", () => {
		const redactor = makeRedactor(config);
		assert.equal(blockToolCall(redactor, "read", { path: ".env" }), undefined);
		const blocking = makeRedactor({ ...config, blockMode: true });
		assert.match(blockToolCall(blocking, "read", { path: ".env" }) ?? "", /blocked/);
		assert.match(blockToolCall(blocking, "bash", { command: "cat .env" }) ?? "", /sensitive/);
	});
});
