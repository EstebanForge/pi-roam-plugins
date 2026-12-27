// The job document's transitions: the one place that writes a job's status, delivery flags, pid identity and the
// document's id counter and directory token. Tools and the watcher call named transitions over the state instead of
// patching fields inline, so the "who posts the wake" rule and the id counter live here and tests reach them through
// this interface.

import type { BgJob, BgState } from "../contract.ts";

/** The id of the next job and the incremented counter: `bg-1`, `bg-2`, ... */
export function nextJobId(state: BgState): string {
	const n = typeof state.nextId === "number" && state.nextId >= 1 ? state.nextId : 1;
	state.nextId = n + 1;
	return `bg-${n}`;
}

/** The document's job directory token: a random one kept in the document (the conversation id is the same in every worker). */
export function ensureDir(state: BgState, randomId: () => string): string {
	if (typeof state.dir !== "string" || state.dir === "") state.dir = randomId();
	return state.dir;
}

/** Adds a job that has not started yet (pid 0) and answers it: the id is allocated here and the job's paths come from it. */
export function addJob(
	state: BgState,
	input: {
		readonly command: string;
		readonly cwd: string;
		readonly startedAt: number;
		readonly waiting: boolean;
		paths(id: string): { readonly logPath: string; readonly exitPath: string };
	},
): BgJob {
	const id = nextJobId(state);
	const { logPath, exitPath } = input.paths(id);
	const job: BgJob = {
		id,
		command: input.command,
		cwd: input.cwd,
		pid: 0,
		logPath,
		exitPath,
		startedAt: input.startedAt,
		status: "running",
		...(input.waiting ? { waiting: true } : {}),
	};
	state.jobs.push(job);
	return job;
}

/** The job with `id`, or `undefined`. */
export function jobOf(state: BgState | undefined, id: string): BgJob | undefined {
	return state?.jobs.find((job) => job.id === id);
}

/** The job with `id` as a copy, for answering after a transaction. */
function snapshot(job: BgJob): BgJob {
	return { ...job };
}

/** Records the process that now leads the job's process group. */
export function markStarted(state: BgState, id: string, pid: number, identity: { readonly bootId?: string; readonly startTicks?: string }): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	job.pid = pid;
	if (identity.bootId !== undefined) job.bootId = identity.bootId;
	if (identity.startTicks !== undefined) job.startTicks = identity.startTicks;
	return snapshot(job);
}

/** A job whose process could not be started: exited at once, not watched and not reported. */
export function markSpawnFailed(state: BgState, id: string, now: number): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	job.status = "exited";
	job.exitCode = -1;
	job.endedAt = now;
	job.waiting = false;
	job.reported = true;
	return snapshot(job);
}

/** A waitFor call matched: the watcher no longer holds the wake. */
export function markMatched(state: BgState, id: string): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	job.waiting = false;
	return snapshot(job);
}

/** A waitFor call saw the job exit before matching: the exit is reported by that call, never by a wake. */
export function markExitedBeforeMatch(state: BgState, id: string, exitCode: number, now: number): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	job.waiting = false;
	job.reported = true;
	if (job.status === "running") {
		job.status = "exited";
		job.exitCode = exitCode;
		job.endedAt = now;
	}
	return snapshot(job);
}

/** A waitFor call stopped waiting (deadline or abort): the watcher holds the wake again. */
export function markWaitStopped(state: BgState, id: string): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	job.waiting = false;
	return snapshot(job);
}

/** The watcher records the exit: a running job becomes exited; a killed one keeps its status. */
export function recordExit(state: BgState, id: string, exitCode: number, now: number): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	if (job.status === "running") {
		job.status = "exited";
		job.exitCode = exitCode;
		job.endedAt = now;
	}
	return snapshot(job);
}

/** bash_kill stopped the job: killed, never to wake the agent. */
export function markKilled(state: BgState, id: string, now: number): BgJob | undefined {
	const job = jobOf(state, id);
	if (job === undefined) return undefined;
	if (job.status !== "killed") {
		job.status = "killed";
		job.endedAt = now;
	}
	job.waiting = false;
	return snapshot(job);
}

/** bash_wait reported these finished jobs: their watcher posts no wake. */
export function markReported(state: BgState, ids: readonly string[]): void {
	for (const id of ids) {
		const job = jobOf(state, id);
		if (job !== undefined && job.status !== "running") job.reported = true;
	}
}

/** Whether the watcher posts a wake for `job`: finished, not killed, not yet reported, and no waitFor call watching. */
export function wakeDue(job: BgJob): boolean {
	return job.status !== "killed" && job.reported !== true && job.waiting !== true;
}

/** The jobs bash_tasks lists: running ones, then finished ones newest first (ten unless `all`). */
export function listedJobs(state: BgState | undefined, all: boolean): BgJob[] {
	const jobs = state?.jobs ?? [];
	const running = jobs.filter((job) => job.status === "running");
	const finished = jobs.filter((job) => job.status !== "running").sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
	return all ? [...running, ...finished] : [...running, ...finished.slice(0, 10)];
}
