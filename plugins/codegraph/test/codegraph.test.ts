import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	annotateFilesResult,
	callCodeGraphTool,
	ensureCodeGraphIndex,
	normalizeFilesPath,
	reindex,
	resolveProjectCwd,
	sanitizeDiagnostic,
	type CodeGraphRunResult,
	type CodeGraphRunner,
} from "../lib/codegraph.ts";

function project(withIndex: boolean): string {
	const dir = mkdtempSync(join(tmpdir(), "cg-test-"));
	if (withIndex) mkdirSync(join(dir, ".codegraph"));
	return dir;
}

function runner(handler: (args: string[]) => Partial<CodeGraphRunResult>): { run: CodeGraphRunner; calls: string[][] } {
	const calls: string[][] = [];
	const run: CodeGraphRunner = async (args) => {
		calls.push(args);
		const result = handler(args);
		return { stdout: "", stderr: "", code: 0, timedOut: false, ...result };
	};
	return { run, calls };
}

describe("codegraph index gate", () => {
	it("reports unavailable when the CLI is missing", async () => {
		const { run } = runner(() => ({ code: 127, stderr: "spawn codegraph ENOENT" }));
		const result = await ensureCodeGraphIndex(project(false), { autoIndex: true, runner: run });
		assert.equal(result.action, "unavailable");
	});

	it("skips a missing index when autoIndex is off and initializes it when on", async () => {
		const dir = project(false);
		const off = runner((args) => (args[0] === "--version" ? { code: 0 } : { code: 0 }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: off.run })).action, "skipped");
		assert.deepEqual(off.calls, [["--version"]]);
		const on = runner((args) => (args[0] === "--version" ? { code: 0 } : { code: 0 }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: true, runner: on.run })).action, "initialized");
		assert.deepEqual(on.calls[1], ["init", "-i"]);
	});

	it("syncs drift, rebuilds a failed status, skips a clean index and treats a lock as busy", async () => {
		const dir = project(true);
		const clean = runner((args) => (args[0] === "--version" ? { code: 0 } : { stdout: JSON.stringify({ initialized: true, pendingChanges: { added: 0, modified: 0, removed: 0 } }) }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: clean.run })).action, "skipped");
		const drift = runner((args) => (args[0] === "--version" ? { code: 0 } : args[0] === "status" ? { stdout: JSON.stringify({ initialized: true, pendingChanges: { added: 2, modified: 0, removed: 1 } }) } : { code: 0 }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: drift.run })).action, "synced");
		assert.deepEqual(drift.calls[2], ["sync", "-q"]);
		const broken = runner((args) => (args[0] === "--version" ? { code: 0 } : args[0] === "status" ? { code: 1, stderr: "corrupt" } : { code: 0 }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: broken.run })).action, "rebuilt");
		assert.deepEqual(broken.calls[2], ["index", "-f", "-q"]);
		const locked = runner((args) => (args[0] === "--version" ? { code: 0 } : { code: 1, stderr: "could not acquire file lock" }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: locked.run })).action, "busy");
		const timedOut = runner((args) => (args[0] === "--version" ? { code: 0 } : { code: -1, timedOut: true }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: timedOut.run })).action, "busy");
	});
});

describe("codegraph helpers", () => {
	it("resolves project paths and normalizes files paths", async () => {
		const dir = project(false);
		assert.equal(await resolveProjectCwd(dir), dir);
		await assert.rejects(resolveProjectCwd("relative/path"), /absolute/);
		await assert.rejects(resolveProjectCwd(join(dir, "missing")), /does not exist/);
		assert.equal(normalizeFilesPath(join(dir, "src", "a.ts"), dir), "src/a.ts");
		assert.equal(normalizeFilesPath(dir, dir), undefined);
		assert.equal(normalizeFilesPath("src/components"), "src/components");
	});

	it("annotates an empty files result and sanitizes diagnostics", () => {
		const text = annotateFilesResult("No files found matching the criteria.", "wrong/prefix");
		assert.ok(text.includes("root-relative POSIX prefix"));
		assert.equal(annotateFilesResult("ok", "x"), "ok");
		const clean = sanitizeDiagnostic("\u001b[31mAPI_KEY=abc123 Bearer tok.en --token xyz\u001b[0m");
		assert.ok(!clean.includes("abc123") && !clean.includes("tok.en") && !clean.includes("xyz"));
		assert.ok(clean.includes("API_KEY=[redacted]"));
		assert.ok(sanitizeDiagnostic("x".repeat(2000)).length <= 1003);
	});
});

describe("codegraph gate failures and manual reindex", () => {
	it("does not report rebuilt or synced when the command failed", async () => {
		const dir = project(true);
		const driftFail = runner((args) => {
			if (args[0] === "--version") return { code: 0 };
			if (args[0] === "status") return { stdout: JSON.stringify({ initialized: true, pendingChanges: { added: 1, modified: 0, removed: 0 } }) };
			return { code: 1, stderr: "boom" };
		});
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: driftFail.run })).action, "unavailable");
		const rebuildFail = runner((args) => (args[0] === "--version" ? { code: 0 } : args[0] === "status" ? { code: 1 } : { code: 1, stderr: "boom" }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: rebuildFail.run })).action, "unavailable");
		const rebuildBusy = runner((args) => (args[0] === "--version" ? { code: 0 } : args[0] === "status" ? { code: 1 } : { code: -1, timedOut: true }));
		assert.equal((await ensureCodeGraphIndex(dir, { autoIndex: false, runner: rebuildBusy.run })).action, "busy");
	});

	it("sync refuses a corrupt index and points at init", async () => {
		const dir = project(true);
		const { run, calls } = runner((args) => (args[0] === "--version" ? { code: 0 } : { code: 1, stderr: "corrupt" }));
		const result = await reindex(dir, "sync", run);
		assert.equal(result.action, "unavailable");
		assert.ok(result.code !== 0);
		assert.ok(result.stderr.includes("init"));
		assert.deepEqual(calls.map((c) => c[0]), ["--version", "status"]);
	});

	it("sync reports a missing index without creating one", async () => {
		const dir = project(false);
		const { run, calls } = runner(() => ({ code: 0 }));
		const result = await reindex(dir, "sync", run);
		assert.equal(result.action, "skipped");
		assert.ok(result.code !== 0);
		assert.deepEqual(calls, [["--version"]]);
	});
});

describe("codegraph MCP session with a fake CLI", () => {
	const fake = mkdtempSync(join(tmpdir(), "cg-fake-"));
	const script = join(fake, "codegraph");
	writeFileSync(
		script,
		`#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] !== "serve") process.exit(0);
const mode = process.env.FAKE_CG_MODE || "ok";
if (mode === "exit") process.exit(3);
let buf = "";
process.stdin.setEncoding("utf8");
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") send(msg.id, { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "fake" } });
    else if (msg.method === "tools/call") {
      if (mode === "error") send(msg.id, { content: [{ type: "text", text: "boom" }], isError: true });
      else if (mode === "split") {
        const full = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "h\u00e9llo" }] } }) + "\\n";
        const bytes = Buffer.from(full, "utf8");
        const mark = bytes.indexOf(Buffer.from("\u00e9", "utf8")[0]);
        process.stdout.write(bytes.subarray(0, mark + 1));
        setTimeout(() => process.stdout.write(bytes.subarray(mark + 1)), 20);
      } else send(msg.id, { content: [{ type: "text", text: "ok:" + msg.params.name + ":" + String(msg.params.arguments.query ?? "") }] });
    }
  }
});
`,
	);
	chmodSync(script, 0o755);
	const projectDir = project(true);
	const previousPath = process.env.PATH;
	const previousMode = process.env.FAKE_CG_MODE;
	process.env.PATH = `${fake}:${previousPath ?? ""}`;

	it("calls a tool through initialize and tools/call", async () => {
		process.env.FAKE_CG_MODE = "ok";
		const text = await callCodeGraphTool("codegraph_search", projectDir, { query: "alpha" });
		assert.equal(text, "ok:codegraph_search:alpha");
	});

	it("throws the tool text on an error result and on an early exit", async () => {
		process.env.FAKE_CG_MODE = "error";
		await assert.rejects(callCodeGraphTool("codegraph_search", projectDir, { query: "x" }), /boom/);
		process.env.FAKE_CG_MODE = "exit";
		await assert.rejects(callCodeGraphTool("codegraph_search", projectDir, { query: "x" }), /exited with code 3|closed/);
	});

	it("decodes a multibyte character split across stdout chunks", async () => {
		process.env.FAKE_CG_MODE = "split";
		const text = await callCodeGraphTool("codegraph_search", projectDir, { query: "x" });
		assert.equal(text, "héllo");
	});

	it("rejects an already aborted signal", async () => {
		process.env.FAKE_CG_MODE = "ok";
		const controller = new AbortController();
		controller.abort();
		await assert.rejects(callCodeGraphTool("codegraph_search", projectDir, { query: "x" }, controller.signal), /aborted|closed/);
	});

	it("restores PATH and mode", () => {
		if (previousPath === undefined) delete process.env.PATH;
		else process.env.PATH = previousPath;
		if (previousMode === undefined) delete process.env.FAKE_CG_MODE;
		else process.env.FAKE_CG_MODE = previousMode;
	});
});
