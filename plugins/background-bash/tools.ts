// The background bash tools: bash_background starts a command detached and returns a task id; bash_output reads its
// log; bash_wait waits for jobs to finish; bash_kill stops a job; bash_tasks lists them. A watcher task per job wakes
// the agent when it exits (watch-task.ts). Commands run on the machine the session's bash runs on (this server only).

import { randomUUID } from "node:crypto";
import { resolve as resolvePath } from "node:path";
import { arr, bool, num, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { BgDoc, type BgJob } from "./contract.ts";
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
	signalJob,
	startDetached,
} from "./lib/run.ts";
import { BgWatchTask } from "./watch-task.ts";

export const GUIDANCE = [
	"bash_background runs a shell command detached in the background on the session's machine and returns a task id (bg-1, bg-2, ...) at once.",
	"Use it for long jobs: a dev server, a build, a watch, a test suite. Do not sleep and poll with bash; start the job with bash_background and continue with other work or end the turn.",
	"When a background job exits, its exit code and the output tail are posted into the conversation, so the agent wakes and can report or continue.",
	"bash_output reads a job's log (offset paging or latest bytes, optional regex filter); bash_wait waits for jobs (any/all, up to 120 s); bash_kill stops a job's process group; bash_tasks lists running and recent jobs.",
	"waitFor on bash_background returns as soon as the output matches the text or regular expression, while the command keeps running (for a server that should stay up).",
].join(" ");

const MAX_WAIT_SECONDS = 120;
const WAIT_FOR_DEFAULT_SECONDS = 30;
const DEFAULT_TAIL_BYTES = 1200;
const WAIT_FOR_SCAN_BYTES = 256 * 1024;
const WAIT_FOR_OVERLAP = 4096;

type DocTx = { doc: (kind: typeof BgDoc, id: never) => Promise<{ jobs: BgJob[]; nextId: number; dir?: string }> };
type JobApi = { readonly conversationId: never; commit: (change: (tx: DocTx) => Promise<void>, context: never) => Promise<unknown> };

function textOut(text: string, details: Record<string, unknown> = {}) {
	return { output: [{ type: "text" as const, text }], details: details as never };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

async function sessionFolder(
	harness: { readonly value: OpenHarness | undefined },
	api: { readonly conversationId: never },
	context: never,
): Promise<{ cwd: string } | { error: string }> {
	try {
		const open = harness.value;
		if (open === undefined) return { error: "no session machine is open yet" };
		const location = await open.location(conversationKey(api.conversationId), context);
		if (location === undefined) return { error: "this session works on no machine" };
		const env = await open.env(location, context);
		if (env === undefined) return { error: "this session's machine is not available" };
		const local = new NodeExecutionEnv({ cwd: "/" });
		if (env.id !== local.id) return { error: `this session works on another machine (${location.folder}); background bash runs on the machine Pi Roam's server runs on` };
		return { cwd: env.cwd };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

function jobLine(job: BgJob): string {
	const state = job.status === "running" ? "running" : job.status === "killed" ? "killed" : `exited ${job.exitCode ?? "?"}`;
	return `${job.id} [${state}] ${job.command}`;
}

function compileMatcher(waitFor: string): (text: string) => boolean {
	try {
		const pattern = new RegExp(waitFor, "m");
		return (text) => pattern.test(text);
	} catch {
		return (text) => text.includes(waitFor);
	}
}

/** The conversation's job directory token: the conversation id is the same in every worker, so a random one is kept in the document. */
async function ensureDir(api: JobApi, context: never): Promise<string> {
	let dir = "";
	await api.commit(async (tx) => {
		const doc = await tx.doc(BgDoc, api.conversationId);
		if (typeof doc.dir !== "string" || doc.dir === "") doc.dir = randomUUID();
		dir = doc.dir;
	}, context);
	return dir;
}

async function markJob(
	api: JobApi,
	context: never,
	jobId: string,
	patch: (job: BgJob, now: number) => void,
	now: number,
): Promise<BgJob | undefined> {
	let found: BgJob | undefined;
	await api.commit(async (tx) => {
		const doc = await tx.doc(BgDoc, api.conversationId);
		const job = doc.jobs.find((entry) => entry.id === jobId);
		if (job === undefined) return;
		patch(job, now);
		found = { ...job };
	}, context);
	return found;
}

export function backgroundBashTools(harness: { readonly value: OpenHarness | undefined }) {
	const bashBackground = defineTool({
		name: "bash_background",
		direct: true,
		description:
			"Run a shell command detached in the background and return at once with a task id (bg-1, bg-2, ...). Use for long jobs (dev server, build, watch, test suite): do not sleep and poll with bash. When the job exits, its exit code and output tail are posted into the conversation. With waitFor, returns as soon as the output matches the text or regular expression while the command keeps running.",
		parameters: obj({
			command: str({ description: "The shell command to run." }),
			cwd: opt(str({ description: "Working folder; defaults to the session's working folder. Relative paths resolve against it." })),
			waitFor: opt(str({ description: "Text or JavaScript regular expression; returns once the output matches (the command keeps running)." })),
			waitForTimeout: opt(num({ description: `Longest wait for waitFor in seconds (default ${WAIT_FOR_DEFAULT_SECONDS}, max ${MAX_WAIT_SECONDS}).` })),
		}),
		execute: async (args, api, context) => {
			const folder = await sessionFolder(harness, api as never, context as never);
			if ("error" in folder) return textOut(`bash_background: ${folder.error}.`, { ok: false });
			const command = typeof args.command === "string" ? args.command : "";
			if (command.trim() === "") return textOut("bash_background: command is required.", { ok: false });
			const cwd = typeof args.cwd === "string" && args.cwd !== "" ? resolvePath(folder.cwd, args.cwd) : folder.cwd;
			cleanupOldJobs();
			const dir = await ensureDir(api as never, context as never);
			const startedAt = api.now();
			const waitFor = typeof args.waitFor === "string" && args.waitFor !== "" ? args.waitFor : undefined;
			let id = "";
			let logPath = "";
			let exitPath = "";
			await api.commit(async (tx) => {
				const doc = await tx.doc(BgDoc, api.conversationId);
				const n = typeof doc.nextId === "number" && doc.nextId >= 1 ? doc.nextId : 1;
				id = `bg-${n}`;
				doc.nextId = n + 1;
				logPath = logPathOf(dir, id);
				exitPath = exitPathOf(dir, id);
				doc.jobs.push({
					id,
					command,
					cwd,
					pid: 0,
					logPath,
					exitPath,
					startedAt,
					status: "running",
					...(waitFor === undefined ? {} : { waiting: true }),
				});
			}, context);
			let pid: number;
			try {
				pid = startDetached(command, cwd, logPath, exitPath).pid;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				await markJob(api as never, context as never, id, (job, now) => {
					job.status = "exited";
					job.exitCode = -1;
					job.endedAt = now;
					job.waiting = false;
					job.reported = true;
				}, api.now());
				return textOut(`bash_background: could not start ${id}: ${message}`, { ok: false, task_id: id });
			}
			const boot = bootId();
			const startTicks = processStartTicks(pid);
			const job = await markJob(api as never, context as never, id, (entry) => {
				entry.pid = pid;
				if (boot !== undefined) entry.bootId = boot;
				if (startTicks !== undefined) entry.startTicks = startTicks;
			}, api.now());
			if (job === undefined) return textOut(`bash_background: task ${id} vanished from the job list.`, { ok: false });

			// The watcher exists before any waiting: a restart, abort or throw below still leaves the job watched.
			await api.createTask(
				BgWatchTask,
				{ jobId: id, pid, logPath, exitPath, ...(boot === undefined ? {} : { bootId: boot }), ...(startTicks === undefined ? {} : { startTicks }) },
				{ ownership: { kind: "conversation" }, background: true, key: `bg-watch:${id}` },
				context,
			);

			if (waitFor !== undefined) {
				const matches = compileMatcher(waitFor);
				const seconds = Math.min(MAX_WAIT_SECONDS, Math.max(1, typeof args.waitForTimeout === "number" && args.waitForTimeout > 0 ? args.waitForTimeout : WAIT_FOR_DEFAULT_SECONDS));
				const deadline = api.now() + seconds * 1000;
				const signal = (context as { abortSignal?: AbortSignal }).abortSignal;
				let offset = 0;
				let overlap = "";
				while (api.now() < deadline && !signal?.aborted) {
					const chunk = readLog(logPath, { offset, maxBytes: WAIT_FOR_SCAN_BYTES });
					if (chunk.nextOffset > offset) {
						const window = overlap + chunk.text;
						offset = chunk.nextOffset;
						overlap = window.slice(-WAIT_FOR_OVERLAP);
						if (matches(window)) {
							await markJob(api as never, context as never, id, (entry) => {
								entry.waiting = false;
							}, api.now());
							const tail = readLog(logPath, { latest: 4000 }).text.trim();
							return textOut(
								`Background task ${id} matched ${JSON.stringify(waitFor)} and keeps running: ${command}${tail === "" ? "" : `\n\n${tail}`}`,
								{ ok: true, task_id: id, matched: true },
							);
						}
						// More output waiting: catch up before sleeping.
						if (chunk.totalBytes > chunk.nextOffset) continue;
					}
					const code = readExitCode(exitPath);
					if (code !== undefined || !isSameProcess(pid, { bootId: boot, startTicks })) {
						const exitCode = code ?? readExitCode(exitPath) ?? -1;
						await markJob(api as never, context as never, id, (entry, now) => {
							entry.waiting = false;
							entry.reported = true;
							if (entry.status === "running") {
								entry.status = "exited";
								entry.exitCode = exitCode;
								entry.endedAt = now;
							}
						}, api.now());
						const output = readLog(logPath, { maxBytes: 16 * 1024 }).text.trim();
						return textOut(
							`Background task ${id} exited with code ${exitCode} before matching ${JSON.stringify(waitFor)}: ${command}${output === "" ? "" : `\n\n${output}`}`,
							{ ok: true, task_id: id, matched: false, exit_code: exitCode },
						);
					}
					await sleep(150, signal);
				}
				await markJob(api as never, context as never, id, (entry) => {
					entry.waiting = false;
				}, api.now());
				const tail = readLog(logPath, { latest: 4000 }).text.trim();
				const reason = signal?.aborted ? "stopped waiting (aborted)" : `still running after ${seconds}s without matching ${JSON.stringify(waitFor)}`;
				return textOut(
					`Background task ${id} ${reason}: ${command}. Use bash_output with id ${id} to read output, bash_wait to wait, bash_kill to stop.${tail === "" ? "" : `\n\n${tail}`}`,
					{ ok: true, task_id: id, matched: false },
				);
			}

			return textOut(
				`Started background task ${id}: ${command}\nUse bash_output with id ${id} to read its output, bash_wait to wait, bash_kill to stop. When it exits the result is posted here.`,
				{ ok: true, task_id: id },
			);
		},
	});

	const bashOutput = defineTool({
		name: "bash_output",
		direct: true,
		description: "Read the output log of a background task: the next bytes from an offset (pass the previous nextOffset), or the newest bytes with latest; optionally only lines matching a JavaScript regular expression filter (max 200 characters).",
		parameters: obj({
			id: str({ description: "The task id (bg-1, bg-2, ...)." }),
			offset: opt(num({ description: "Byte offset to read from (the previous answer's nextOffset)." })),
			latest: opt(num({ description: "Read the newest N bytes instead of from an offset." })),
			filter: opt(str({ description: "Only lines matching this JavaScript regular expression (max 200 characters)." })),
		}),
		execute: async (args, api, context) => {
			const id = typeof args.id === "string" ? args.id : "";
			const state = await api.snapshot(BgDoc, api.conversationId, context);
			const job = state?.jobs.find((entry) => entry.id === id);
			if (job === undefined) return textOut(`Unknown task ${id}. Use bash_tasks to list background jobs.`, { ok: false });
			const chunk = readLog(job.logPath, {
				...(typeof args.offset === "number" ? { offset: args.offset } : {}),
				...(typeof args.latest === "number" ? { latest: args.latest } : {}),
			});
			const filtered = filterLines(chunk.text, typeof args.filter === "string" ? args.filter : undefined);
			if (filtered.error !== undefined) return textOut(`bash_output: ${filtered.error}.`, { ok: false });
			const stateText = job.status === "running" ? "running" : job.status === "killed" ? "killed" : `exited with code ${job.exitCode ?? "?"}`;
			const header = `${job.id} (${stateText}; ${chunk.totalBytes} bytes, next offset ${chunk.nextOffset})`;
			return textOut(`${header}\n\n${filtered.text.trimEnd()}`, { ok: true, id: job.id, status: job.status, exitCode: job.exitCode, nextOffset: chunk.nextOffset, totalBytes: chunk.totalBytes });
		},
	});

	const bashWait = defineTool({
		name: "bash_wait",
		direct: true,
		description: `Wait for background tasks to finish: any or all of the given ids, up to ${MAX_WAIT_SECONDS} seconds. Returns each task's state and output tail; on timeout, the snapshot so far.`,
		parameters: obj({
			ids: arr(str(), { description: "Task ids to wait for (bg-1, bg-2, ...)." }),
			mode: opt(oneOf("any", "all", { description: "Wait for any (default) or all of the tasks." })),
			timeout: opt(num({ description: `Longest wait in seconds (default 30, max ${MAX_WAIT_SECONDS}).` })),
		}),
		execute: async (args, api, context) => {
			const requested = (Array.isArray(args.ids) ? args.ids : []).map(String).filter((id) => id !== "");
			if (requested.length === 0) return textOut("bash_wait: ids is required.", { ok: false });
			const mode = args.mode === "all" ? "all" : "any";
			const seconds = Math.min(MAX_WAIT_SECONDS, Math.max(1, typeof args.timeout === "number" && args.timeout > 0 ? args.timeout : 30));
			const deadline = api.now() + seconds * 1000;
			const signal = (context as { abortSignal?: AbortSignal }).abortSignal;
			const snapshot = async () => {
				const state = await api.snapshot(BgDoc, api.conversationId, context);
				return { jobs: state?.jobs ?? [] };
			};
			const initial = await snapshot();
			const missing = requested.filter((id) => !initial.jobs.some((job) => job.id === id));
			const ids = requested.filter((id) => !missing.includes(id));
			const pick = (all: BgJob[]) => ids.map((id) => all.find((entry) => entry.id === id)).filter((job): job is BgJob => job !== undefined);
			let jobs = pick(initial.jobs);
			const done = (list: BgJob[]) => {
				if (list.length === 0) return true;
				const finished = list.filter((job) => job.status !== "running").length;
				if (mode === "all") return finished === list.length;
				return finished > 0;
			};
			while (!done(jobs) && api.now() < deadline && !signal?.aborted) {
				await sleep(250, signal);
				jobs = pick((await snapshot()).jobs);
			}
			// Jobs this call reports as finished are marked observed so their watcher does not post a second wake.
			const finished = jobs.filter((job) => job.status !== "running" && job.reported !== true);
			if (finished.length > 0) {
				await api.commit(async (tx) => {
					const doc = await tx.doc(BgDoc, api.conversationId);
					for (const job of finished) {
						const found = doc.jobs.find((entry) => entry.id === job.id);
						if (found !== undefined && found.status !== "running") found.reported = true;
					}
				}, context);
			}
			const lines = jobs.map((job) => {
				const tail = readLog(job.logPath, { latest: DEFAULT_TAIL_BYTES }).text.trim();
				return `${jobLine(job)}${tail === "" ? "" : `\n${tail}`}`;
			});
			if (missing.length > 0) lines.push(`Unknown: ${missing.join(", ")}`);
			return textOut(lines.join("\n\n") || "No such background tasks.", {
				ok: jobs.length > 0,
				done: done(jobs),
				ids: jobs.map((job) => ({ id: job.id, status: job.status, exitCode: job.exitCode })),
				...(missing.length > 0 ? { unknown: missing } : {}),
			});
		},
	});

	const bashKill = defineTool({
		name: "bash_kill",
		direct: true,
		description: "Stop a background task and everything it started: SIGTERM to its process group, then SIGKILL after 2 seconds.",
		parameters: obj({ id: str({ description: "The task id (bg-1, bg-2, ...)." }) }),
		execute: async (args, api, context) => {
			const id = typeof args.id === "string" ? args.id : "";
			const state = await api.snapshot(BgDoc, api.conversationId, context);
			const job = state?.jobs.find((entry) => entry.id === id);
			if (job === undefined) return textOut(`Unknown task ${id}. Use bash_tasks to list background jobs.`, { ok: false });
			// A command like `server &` exits its wrapper while the group still lives: kill the group when it is alive.
			const alive = job.status === "running" || groupAlive(job.pid);
			if (!alive) return textOut(`Background task ${id} is not running (${job.status === "killed" ? "killed" : `exited with code ${job.exitCode ?? "?"}`}).`, { ok: true, id, status: job.status });
			// Mark killed first: the watcher then completes without posting a wake message.
			await markJob(api as never, context as never, id, (entry, now) => {
				if (entry.status !== "killed") {
					entry.status = "killed";
					entry.endedAt = now;
				}
				entry.waiting = false;
			}, api.now());
			signalJob(job.pid, "SIGTERM");
			const deadline = api.now() + 2000;
			while (groupAlive(job.pid) && api.now() < deadline) await sleep(100);
			if (groupAlive(job.pid)) signalJob(job.pid, "SIGKILL");
			return textOut(`Killed background task ${id}: ${job.command}`, { ok: true, id, status: "killed" });
		},
	});

	const bashTasks = defineTool({
		name: "bash_tasks",
		direct: true,
		description: "List the conversation's background tasks: running ones and the ten most recent finished jobs (all with all: true).",
		parameters: obj({ all: opt(bool({ description: "List every job of the conversation, not only the recent ones." })) }),
		execute: async (args, api, context) => {
			const state = await api.snapshot(BgDoc, api.conversationId, context);
			const jobs = state?.jobs ?? [];
			if (jobs.length === 0) return textOut("No background tasks.", { ok: true, jobs: [] });
			const running = jobs.filter((job) => job.status === "running");
			const finished = jobs.filter((job) => job.status !== "running").sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
			const shown = args.all === true ? [...running, ...finished] : [...running, ...finished.slice(0, 10)];
			return textOut(shown.map(jobLine).join("\n"), { ok: true, jobs: shown.map((job) => ({ id: job.id, status: job.status, exitCode: job.exitCode })) });
		},
	});

	return [bashBackground, bashOutput, bashWait, bashKill, bashTasks];
}
