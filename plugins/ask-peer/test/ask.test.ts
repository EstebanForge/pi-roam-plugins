import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DEFAULTS, loadConfig } from "../config.ts";
import {
	AGY_MODEL_PARAM_DESCRIPTION,
	buildAgyArgs,
	buildClaudeArgs,
	buildCodexArgs,
	consumeClaudeEvent,
	consumeCodexEvent,
	emptyClaudeEventState,
	emptyCodexEventState,
	mergeCatalog,
	parseModelLine,
	resolveAgyModel,
	type ModelEntry,
} from "../lib/index.ts";
import { runProcess } from "../lib/run.ts";
import { splitArgs } from "../tools.ts";

describe("ask", () => {
	it("builds the claude arguments for each mode", () => {
		const full = buildClaudeArgs({ model: "sonnet", effort: "default", mode: "full", allowFullMode: true, extraArgs: [] });
		assert.ok(full.includes("--permission-mode"));
		assert.ok(full.includes("bypassPermissions"));
		const read = buildClaudeArgs({ model: "opus", effort: "high", mode: "read", allowFullMode: true, extraArgs: [] });
		assert.ok(read.includes("--allowedTools"));
		assert.ok(read.includes("--effort"));
		const none = buildClaudeArgs({ model: "haiku", effort: "default", mode: "none", allowFullMode: true, extraArgs: [] });
		assert.deepEqual(none.slice(none.indexOf("--tools"), none.indexOf("--tools") + 2), ["--tools", ""]);
	});

	it("builds the codex arguments and consumes its events", () => {
		const args = buildCodexArgs({ model: "gpt-6", reasoning: "medium", sandbox: "read-only", cwd: "/tmp", extraArgs: [], prompt: "hi" });
		assert.deepEqual(args.slice(0, 3), ["exec", "--json", "--skip-git-repo-check"]);
		const resumed = buildCodexArgs({ model: null, reasoning: "medium", sandbox: "read-only", cwd: "/tmp", sessionId: "01a2a98b-a550-79d1-a082-68927259e56f", extraArgs: [], prompt: "hi" });
		assert.ok(resumed.includes("-c"));
		assert.ok(resumed.includes('sandbox_mode="read-only"'));
		assert.ok(args.includes("-C"));
		assert.ok(args.includes("--"));
		const state = emptyCodexEventState();
		consumeCodexEvent({ type: "thread.started", thread_id: "t1" }, state);
		consumeCodexEvent({ type: "item.completed", item: { id: "1", type: "agent_message", text: "done" } }, state);
		assert.equal(state.sessionId, "t1");
		assert.equal(state.finalMessage, "done");
	});

	it("builds the agy arguments and consumes claude events", () => {
		const args = buildAgyArgs({ cwd: "/tmp", resolved: { model: "gemini-helium" }, mode: "accept-edits", skipPermissions: true, timeoutMinutes: 30, extraArgs: [], prompt: "hi" });
		assert.ok(args.includes("--mode"));
		assert.ok(args.includes("--dangerously-skip-permissions"));
		assert.ok(args.includes("-p"));
		const state = emptyClaudeEventState();
		consumeClaudeEvent({ type: "system", subtype: "init", session_id: "s1" }, state);
		consumeClaudeEvent({ type: "result", result: "answer", total_cost_usd: 0.5 }, state);
		assert.equal(state.sessionId, "s1");
		assert.equal(state.finalMessage, "answer");
		assert.equal(state.costUsd, 0.5);
	});

	it("splits extra arguments like a shell and loads config overrides", () => {
		assert.deepEqual(splitArgs('--foo "a b" --bar'), ["--foo", "a b", "--bar"]);
		assert.equal(loadConfig("/nonexistent/ask.json").claude.defaultModel, DEFAULTS.claude.defaultModel);
		const dir = mkdtempSync(join(tmpdir(), "ask-"));
		const path = join(dir, "ask.json");
		writeFileSync(path, JSON.stringify({ claude: { defaultModel: "opus", timeoutMinutes: 10 }, antigravity: { defaultThinking: "high" } }));
		const config = loadConfig(path);
		assert.equal(config.claude.defaultModel, "opus");
		assert.equal(config.claude.timeoutMinutes, 10);
		assert.equal(config.antigravity.defaultThinking, "high");
		assert.equal(config.codex.defaultSandbox, "danger-full-access");
	});
});

describe("agy model resolution", () => {
	const entries = (lines: string[]): ModelEntry[] =>
		mergeCatalog(lines.map(parseModelLine).filter((e): e is ModelEntry => e !== null));
	const catalog = entries([
		"gemini-helium-low       Gemini Helium (Low)",
		"gemini-helium-medium    Gemini Helium (Medium)",
		"gemini-helium-high      Gemini Helium (High)",
		"gemini-helium-xhigh     Gemini Helium (XHigh)",
		"gemini-pro-orchestrator-neon  Orchestrator (Neon)",
	]);

	it("resolves exact slugs, bare base slugs, and the sonnet/opus aliases", () => {
		assert.deepEqual(resolveAgyModel("gemini-helium", catalog, "medium"), { model: "gemini-helium", effort: "medium" });
		assert.deepEqual(resolveAgyModel("gemini-helium-high", catalog, "medium"), { model: "gemini-helium", effort: "high" });
		assert.deepEqual(resolveAgyModel("gemini-pro-orchestrator-neon", catalog, "medium"), { model: "gemini-pro-orchestrator-neon" });
		assert.deepEqual(resolveAgyModel("sonnet", catalog, "medium"), { model: "claude-sonnet-5-5", effort: "medium" });
		assert.deepEqual(resolveAgyModel("opus", catalog, "high"), { model: "claude-opus-5-5", effort: "high" });
	});

	it("leaves retired family aliases unresolved instead of guessing", () => {
		assert.equal(resolveAgyModel("flash", catalog, "medium"), null);
		assert.equal(resolveAgyModel("pro", catalog, "medium"), null);
		assert.equal(resolveAgyModel("gemini", catalog, "medium"), null);
		assert.equal(resolveAgyModel("", catalog, "medium"), null);
		assert.equal(resolveAgyModel("gemini-pro-orchestrator", [entries(["gemini-pro-orchestrator-neon"]).find((e) => e.full === "gemini-pro-orchestrator-neon")!], "medium"), null);
	});

	it("the model parameter description points at agy models", () => {
		assert.ok(AGY_MODEL_PARAM_DESCRIPTION.includes("agy models"));
		assert.ok(!AGY_MODEL_PARAM_DESCRIPTION.includes("'flash'"));
	});
});

describe("ask-peer child environment", () => {
	it("passes the given environment to the child process", async () => {
		const outcome = await runProcess({
			binary: process.execPath,
			args: ["-e", "console.log(process.env.PI_ASK_PEER_ENV ?? 'unset')"],
			timeoutMs: 10_000,
			env: { ...process.env, PI_ASK_PEER_ENV: "from-caller" },
		});
		assert.equal(outcome.exitCode, 0);
		assert.equal(outcome.stdoutRaw.trim(), "from-caller");
	});
});
