import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BgDoc, type BgJob } from "../contract.ts";
import { addJob, ensureDir, jobOf, listedJobs, markExitedBeforeMatch, markKilled, markMatched, markReported, markSpawnFailed, markStarted, markWaitStopped, recordExit, wakeDue } from "../lib/jobs.ts";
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

describe("job transitions (lib/jobs.ts)", () => {
	const state = () => ({ jobs: [], nextId: 1 }) as { jobs: BgJob[]; nextId: number; dir?: string };

	it("adds jobs with consecutive ids and keeps the directory token", () => {
		const doc = state();
		const first = addJob(doc, { command: "a", cwd: "/", startedAt: 1, waiting: true, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		const second = addJob(doc, { command: "b", cwd: "/", startedAt: 2, waiting: false, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		assert.equal(first.id, "bg-1");
		assert.equal(second.id, "bg-2");
		assert.equal(first.waiting, true);
		assert.equal(second.waiting, undefined);
		assert.equal(doc.nextId, 3);
		assert.equal(ensureDir(doc, () => "token"), "token");
		assert.equal(ensureDir(doc, () => "other"), "token");
		assert.equal(jobOf(doc, "bg-2")?.command, "b");
	});

	it("records the started process and the spawn failure", () => {
		const doc = state();
		addJob(doc, { command: "a", cwd: "/", startedAt: 1, waiting: true, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		const started = markStarted(doc, "bg-1", 42, { bootId: "b", startTicks: "7" });
		assert.deepEqual([started?.pid, started?.bootId, started?.startTicks], [42, "b", "7"]);
		const failed = markSpawnFailed(doc, "bg-1", 99);
		assert.deepEqual([failed?.status, failed?.exitCode, failed?.endedAt, failed?.waiting, failed?.reported], ["exited", -1, 99, false, true]);
		assert.equal(wakeDue(failed!), false);
	});

	it("tracks waitFor: matched, exited before match, stopped waiting", () => {
		const doc = state();
		addJob(doc, { command: "a", cwd: "/", startedAt: 1, waiting: true, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		assert.equal(markMatched(doc, "bg-1")?.waiting, false);
		doc.jobs[0]!.waiting = true;
		const exited = markExitedBeforeMatch(doc, "bg-1", 3, 50);
		assert.deepEqual([exited?.status, exited?.exitCode, exited?.endedAt, exited?.waiting, exited?.reported], ["exited", 3, 50, false, true]);
		assert.equal(wakeDue(exited!), false);
		doc.jobs[0]!.waiting = true;
		assert.equal(markWaitStopped(doc, "bg-1")?.waiting, false);
	});

	it("records exits, keeps killed status, and only wakes unreported live exits", () => {
		const doc = state();
		addJob(doc, { command: "a", cwd: "/", startedAt: 1, waiting: false, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		const exited = recordExit(doc, "bg-1", 0, 10);
		assert.deepEqual([exited?.status, exited?.exitCode, exited?.endedAt], ["exited", 0, 10]);
		assert.equal(wakeDue(exited!), true);
		markReported(doc, ["bg-1"]);
		assert.equal(wakeDue(doc.jobs[0]!), false);

		addJob(doc, { command: "b", cwd: "/", startedAt: 2, waiting: false, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		const killed = markKilled(doc, "bg-2", 20);
		assert.deepEqual([killed?.status, killed?.endedAt, killed?.waiting], ["killed", 20, false]);
		const afterKill = recordExit(doc, "bg-2", 137, 30);
		assert.equal(afterKill?.status, "killed");
		assert.equal(wakeDue(afterKill!), false);
	});

	it("lists running jobs first and finished ones newest first", () => {
		const doc = state();
		for (let i = 1; i <= 12; i++) addJob(doc, { command: `c${i}`, cwd: "/", startedAt: i, waiting: false, paths: (id) => ({ logPath: `/l-${id}`, exitPath: `/e-${id}` }) });
		for (let i = 0; i < 12; i++) doc.jobs[i]!.status = "exited";
		doc.jobs[11]!.status = "running";
		for (let i = 0; i < 11; i++) doc.jobs[i]!.endedAt = 100 + i;
		const recent = listedJobs(doc, false).map((job) => job.id);
		assert.equal(recent[0], "bg-12");
		assert.equal(recent.length, 11);
		assert.equal(recent[1], "bg-11");
		assert.equal(listedJobs(doc, true).length, 12);
	});
});
