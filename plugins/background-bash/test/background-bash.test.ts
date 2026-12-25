import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BgDoc } from "../contract.ts";
import {
	bootId,
	cleanupOldJobs,
	exitPathOf,
	filterLines,
	groupAlive,
	isSameProcess,
	logPathOf,
	processStartTicks,
	readExitCode,
	readLog,
	shellQuote,
	signalJob,
	startDetached,
} from "../lib/run.ts";
import { wakeText } from "../watch-task.ts";

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
}

describe("background-bash", () => {
	it("quotes shell words and filters log lines", () => {
		assert.equal(shellQuote("/tmp/a b'c"), "'/tmp/a b'\\''c'");
		assert.equal(filterLines("alpha\nbeta\ngamma", "^b").text, "beta");
		assert.ok(filterLines("alpha", "[").error !== undefined);
		assert.ok(filterLines("alpha", "x".repeat(201)).error !== undefined);
		assert.equal(filterLines("alpha", undefined).text, "alpha");
	});

	it("runs a detached command, records its exit code and log", async () => {
		const dir = mkdtempSync(join(tmpdir(), "bg-test-"));
		const logPath = join(dir, "bg-1.log");
		const exitPath = join(dir, "bg-1.exit");
		const { pid } = startDetached("echo hello; echo err >&2; exit 3", dir, logPath, exitPath);
		assert.ok(pid > 0);
		await waitFor(() => readExitCode(exitPath) !== undefined);
		assert.equal(readExitCode(exitPath), 3);
		await waitFor(() => readLog(logPath).text.includes("hello"));
		const chunk = readLog(logPath);
		assert.ok(chunk.text.includes("hello") && chunk.text.includes("err"));
		assert.equal(chunk.nextOffset, chunk.totalBytes);
		assert.equal(readLog(logPath, { offset: chunk.totalBytes }).text, "");
		assert.equal(readLog(logPath, { latest: 5 }).text, chunk.text.slice(-5));
	});

	it("refuses a missing working folder before spawning", () => {
		const dir = mkdtempSync(join(tmpdir(), "bg-test-"));
		assert.throws(() => startDetached("echo hi", join(dir, "nope"), join(dir, "x.log"), join(dir, "x.exit")), /working folder/);
		assert.equal(existsSync(join(dir, "x.log")), false);
	});

	it("kills a job's process group and probes the group", async () => {
		const dir = mkdtempSync(join(tmpdir(), "bg-test-"));
		const logPath = join(dir, "bg-2.log");
		const exitPath = join(dir, "bg-2.exit");
		const { pid } = startDetached("sleep 30", dir, logPath, exitPath);
		assert.equal(groupAlive(pid), true);
		signalJob(pid, "SIGTERM");
		await waitFor(() => !groupAlive(pid));
		assert.equal(groupAlive(pid), false);
	});

	it("tells the job's process from a reused pid", async () => {
		const dir = mkdtempSync(join(tmpdir(), "bg-test-"));
		const { pid } = startDetached("sleep 30", dir, join(dir, "i.log"), join(dir, "i.exit"));
		const identity = { ...(bootId() === undefined ? {} : { bootId: bootId() as string }), ...(processStartTicks(pid) === undefined ? {} : { startTicks: processStartTicks(pid) as string }) };
		assert.equal(isSameProcess(pid, identity), true);
		if (identity.startTicks !== undefined) {
			assert.equal(isSameProcess(pid, { ...identity, startTicks: "0" }), false);
		}
		if (identity.bootId !== undefined) {
			assert.equal(isSameProcess(pid, { ...identity, bootId: "other-boot" }), false);
		}
		signalJob(pid, "SIGKILL");
		await waitFor(() => !groupAlive(pid));
	});

	it("formats the wake message with exit state and tail", () => {
		const text = wakeText(
			{ id: "bg-1", command: "npm run build", cwd: "/work", pid: 1, logPath: "/l", exitPath: "/e", startedAt: 0, status: "exited", exitCode: 0, endedAt: 2500 },
			"built in 2s",
		);
		assert.ok(text.includes("Background task bg-1 exited with code 0 after 2.5s: npm run build"));
		assert.ok(text.includes("built in 2s"));
		assert.ok(text.includes("bash_output with id bg-1"));
	});

	it("names per-conversation paths under a unique directory token and cleans old ones", () => {
		assert.ok(logPathOf("dir-token", "bg-1").endsWith("/pi-roam-bg/dir-token/bg-1.log"));
		assert.ok(exitPathOf("dir-token", "bg-1").endsWith("/pi-roam-bg/dir-token/bg-1.exit"));
		cleanupOldJobs();
		assert.ok(BgDoc !== undefined);
	});
});
