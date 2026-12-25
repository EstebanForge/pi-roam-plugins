// Starting, killing and reading detached background commands. A job is `sh -c` in its own session (Node's detached
// spawn calls setsid), stdout and stderr go to its log file, and a wrapper writes the exit code to its exit file so the
// watcher task learns it without holding the child.

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function stateRoot(): string {
	return process.env.XDG_STATE_HOME && process.env.XDG_STATE_HOME !== "" ? process.env.XDG_STATE_HOME : join(homedir(), ".local", "state");
}

export function jobsRoot(): string {
	return join(stateRoot(), "pi-roam-bg");
}

/** The directory of one conversation's jobs (`dir` is the document's unique token, not the conversation id). */
export function jobDir(dir: string): string {
	return join(jobsRoot(), dir);
}

export function logPathOf(dir: string, id: string): string {
	return join(jobDir(dir), `${id}.log`);
}

export function exitPathOf(dir: string, id: string): string {
	return join(jobDir(dir), `${id}.exit`);
}

/** `value` quoted as one POSIX shell word. */
export function shellQuote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The kernel boot id (Linux), or undefined where /proc is not readable. */
export function bootId(): string | undefined {
	try {
		return readFileSync("/proc/sys/kernel/random/boot_id", "utf-8").trim() || undefined;
	} catch {
		return undefined;
	}
}

/** Field 22 of /proc/<pid>/stat (process start time in clock ticks since boot), or undefined. */
export function processStartTicks(pid: number): string | undefined {
	if (!(pid > 0)) return undefined;
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
		const close = stat.lastIndexOf(")");
		if (close === -1) return undefined;
		const fields = stat.slice(close + 2).split(" ");
		// After comm: field 3 is state, so starttime (field 22) is index 19.
		return fields[19];
	} catch {
		return undefined;
	}
}

/** Whether the process `pid` is still alive (signal 0 probe). */
export function isAlive(pid: number): boolean {
	if (!(pid > 0)) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Whether any process of the group `pid` is alive (the leader may have exited while a child of the group lives). */
export function groupAlive(pid: number): boolean {
	if (!(pid > 0)) return false;
	try {
		process.kill(-pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Whether `pid` is the same process the job started: same boot and same start ticks where /proc is readable. */
export function isSameProcess(pid: number, expected: { bootId?: string; startTicks?: string }): boolean {
	if (!isAlive(pid)) return false;
	if (expected.bootId !== undefined) {
		const now = bootId();
		if (now === undefined || now !== expected.bootId) return false;
	}
	if (expected.startTicks !== undefined) {
		const now = processStartTicks(pid);
		if (now === undefined || now !== expected.startTicks) return false;
	}
	return true;
}

/** Starts `command` detached in its own process group; returns the leader's pid (the job's process group id). */
export function startDetached(command: string, cwd: string, logPath: string, exitPath: string): { pid: number } {
	try {
		if (!statSync(cwd).isDirectory()) throw new Error(`working folder is not a directory: ${cwd}`);
	} catch (error) {
		if (error instanceof Error && error.message.startsWith("working folder")) throw error;
		throw new Error(`working folder does not exist: ${cwd}`);
	}
	mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 });
	// A stale exit file from an earlier job with the same id would report this one as finished at once.
	try {
		unlinkSync(exitPath);
	} catch {
		// Not there.
	}
	const wrapped = `(\n${command}\n); __bg_status=$?; printf '%s' "$__bg_status" > ${shellQuote(exitPath)}`;
	const fd = openSync(logPath, "a", 0o600);
	try {
		const child = spawn("sh", ["-c", wrapped], { cwd, detached: true, stdio: ["ignore", fd, fd] });
		// A spawn failure (missing cwd, EACCES) is emitted asynchronously; without a listener it would crash the worker.
		child.on("error", () => {});
		child.unref();
		if (child.pid === undefined) throw new Error("the shell did not start");
		return { pid: child.pid };
	} finally {
		closeSync(fd);
	}
}

/** The exit code the wrapper wrote, or undefined while the command has not exited. */
export function readExitCode(exitPath: string): number | undefined {
	if (!existsSync(exitPath)) return undefined;
	try {
		const raw = readFileSync(exitPath, "utf-8").trim();
		if (raw === "") return undefined;
		const code = Number(raw);
		return Number.isFinite(code) ? code : -1;
	} catch {
		return undefined;
	}
}

/** Sends `signal` to the job's process group (falls back to the pid). */
export function signalJob(pid: number, signal: NodeJS.Signals): boolean {
	if (!(pid > 0)) return false;
	try {
		process.kill(-pid, signal);
		return true;
	} catch {
		try {
			process.kill(pid, signal);
			return true;
		} catch {
			return false;
		}
	}
}

export type LogChunk = { text: string; nextOffset: number; totalBytes: number };

/** Reads a chunk of `logPath`: from byte `offset`, or the last `latest` bytes; at most `maxBytes` per call. */
export function readLog(logPath: string, options: { offset?: number; latest?: number; maxBytes?: number } = {}): LogChunk {
	const maxBytes = Math.max(1, options.maxBytes ?? 64 * 1024);
	let totalBytes = 0;
	try {
		totalBytes = statSync(logPath).size;
	} catch {
		return { text: "", nextOffset: 0, totalBytes: 0 };
	}
	let start: number;
	let end: number;
	if (options.latest !== undefined) {
		end = totalBytes;
		start = Math.max(0, totalBytes - Math.max(1, Math.min(options.latest, maxBytes)));
	} else {
		start = Math.max(0, Math.min(options.offset ?? 0, totalBytes));
		end = Math.min(totalBytes, start + maxBytes);
	}
	if (end <= start) return { text: "", nextOffset: start, totalBytes };
	const length = end - start;
	const buffer = Buffer.alloc(length);
	const fd = openSync(logPath, "r");
	try {
		readSync(fd, buffer, 0, length, start);
	} finally {
		closeSync(fd);
	}
	return { text: buffer.toString("utf-8"), nextOffset: end, totalBytes };
}

/** Longest accepted filter pattern, and the longest prefix of a line it is tested against. */
export const MAX_FILTER_PATTERN = 200;
export const MAX_FILTER_LINE = 4000;

export type FilterResult = { text: string; error?: string };

/** Lines of `text` matching the JavaScript regular expression `filter`; an invalid or oversized pattern is an error. */
export function filterLines(text: string, filter: string | undefined): FilterResult {
	if (filter === undefined || filter === "") return { text };
	if (filter.length > MAX_FILTER_PATTERN) return { text: "", error: `filter is longer than ${MAX_FILTER_PATTERN} characters` };
	let pattern: RegExp;
	try {
		pattern = new RegExp(filter);
	} catch {
		return { text: "", error: "filter is not a valid JavaScript regular expression" };
	}
	const matched = text
		.split("\n")
		.filter((line) => pattern.test(line.slice(0, MAX_FILTER_LINE)));
	return { text: matched.join("\n") };
}

/** Removes job directories older than `maxAgeDays` (best effort; logs are kept after a job ends for bash_output). */
export function cleanupOldJobs(maxAgeDays = 7, now = Date.now()): void {
	try {
		const root = jobsRoot();
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const dir = join(root, entry.name);
			try {
				if (now - statSync(dir).mtimeMs > maxAgeDays * 24 * 60 * 60 * 1000) rmSync(dir, { recursive: true, force: true });
			} catch {
				// Best effort.
			}
		}
	} catch {
		// Root missing or unreadable.
	}
}
