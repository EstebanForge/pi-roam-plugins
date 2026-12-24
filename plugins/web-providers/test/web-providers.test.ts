import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { executionSettings, loadConfig } from "../config.ts";
import { extractBraveTags } from "../lib/brave.ts";
import { formatAnswerResponses, formatContentsResponse, formatSearchResponses, truncateAndSave } from "../lib/format.ts";
import { resolveConfigValue } from "../lib/values.ts";
import { guidelinesText, resolveProvider, webTools } from "../tools.ts";

function writeConfig(value: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "web-providers-"));
	const path = join(dir, "web-providers.json");
	writeFileSync(path, JSON.stringify(value));
	return path;
}

describe("web-providers", () => {
	it("resolves literal, env and command credential references", () => {
		assert.equal(resolveConfigValue("literal-key"), "literal-key");
		assert.equal(resolveConfigValue("SOME_UNSET_ENV_NAME"), undefined);
		process.env.WEB_PROVIDERS_TEST_KEY = "from-env";
		try {
			assert.equal(resolveConfigValue("WEB_PROVIDERS_TEST_KEY"), "from-env");
		} finally {
			delete process.env.WEB_PROVIDERS_TEST_KEY;
		}
		assert.equal(resolveConfigValue("!printf hello"), "hello");
	});

	it("loads the config and resolves mapped providers per capability", () => {
		const path = writeConfig({
			tools: { search: "exa", contents: "exa", answer: "brave", research: "brave" },
			providers: {
				exa: { credentials: { api: "exa-key" }, options: { search: { type: "neural" } } },
				brave: { credentials: { search: "brave-key" } },
			},
			settings: { requestTimeoutMs: 1000, retryCount: 1 },
		});
		const config = loadConfig(path);
		assert.equal(config.tools.search, "exa");
		assert.deepEqual(config.providers.exa?.options?.search, { type: "neural" });
		assert.equal(resolveProvider(config, "search")?.id, "exa");
		assert.equal(resolveProvider(config, "contents")?.id, "exa");
		// Brave answer needs the answers key, which is not set.
		assert.equal(resolveProvider(config, "answer"), undefined);
		assert.equal(guidelinesText(config)?.includes("Exa"), true);
		assert.equal(guidelinesText(config)?.includes("web_answer"), false);
		const tools = webTools(config);
		assert.deepEqual(tools.map((t) => t.name), ["web_search", "web_contents"]);
		assert.equal(executionSettings(config, config.providers.exa).requestTimeoutMs, 1000);
		assert.equal(executionSettings(config, config.providers.exa).retryCount, 1);
		assert.equal(executionSettings(config, config.providers.exa).researchTimeoutMs, 1_800_000);
	});

	it("strips Brave structured tags and keeps citations", () => {
		const parsed = extractBraveTags('Before <citation>{"title":"T","url":"https://x.test"}</citation> <answer>{"answer":"The answer"}</answer> after');
		assert.equal(parsed.answer.replace(/\s+/g, " ").trim(), "Before The answer after");
		assert.deepEqual(parsed.citations, [{ title: "T", url: "https://x.test" }]);
	});

	it("formats search, contents and answer results", () => {
		const search = formatSearchResponses([
			{ query: "a", response: { provider: "exa", results: [{ title: "T", url: "https://x.test", snippet: "snip" }] } },
			{ query: "b", error: "boom" },
		]);
		assert.ok(search.includes('## Query 1: "a"'));
		assert.ok(search.includes("1. [T](<https://x.test>)"));
		assert.ok(search.includes('## Query 2: "b"\n\nSearch failed: boom'));
		assert.equal(formatSearchResponses([{ query: "a", response: { provider: "exa", results: [] } }]), "No results found.");
		const contents = formatContentsResponse({ provider: "exa", answers: [{ url: "https://x.test", content: "Body" }, { url: "https://y.test", error: "No content returned for this URL." }] });
		assert.ok(contents.includes("## 1. https://x.test\n\nBody"));
		assert.ok(contents.includes("## 2. Error: https://y.test"));
		const answer = formatAnswerResponses([{ query: "q", response: { provider: "exa", text: "A", itemCount: 0 } }]);
		assert.equal(answer, "A");
	});

	it("truncates large output and saves the full text to a file", () => {
		const small = "a\nb";
		assert.equal(truncateAndSave(small, "test"), small);
		const big = Array.from({ length: 2500 }, (_, i) => `line ${i}`).join("\n");
		const out = truncateAndSave(big, "test");
		assert.ok(out.includes("[Output truncated: 2000 of 2500 lines"));
		assert.ok(out.includes("Full output saved to:"));
		const oneLine = "x".repeat(60_000);
		const sliced = truncateAndSave(oneLine, "test");
		assert.ok(sliced.startsWith("x"));
		assert.ok(sliced.includes("[Output truncated: 1 of 1 lines"));
	});
});
