// The watcher task of one background job: polls the process and its exit file, records the exit in the conversation's
// job document, and submits a steer message into the conversation with the exit state and the output tail, so the
// agent wakes and can report or continue. A killed job, or one a tool already reported, completes without a message.
// Background tasks do not keep the conversation busy or block idle, and resume after a worker restart.

import type { Context } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { defineTask, type TaskRuntime } from "@earendil-works/pi-roam/v1/worker";
import { BgDoc, type BgJob } from "./contract.ts";
import { isSameProcess, readExitCode, readLog, signalJob } from "./lib/run.ts";
import { backgroundBashPlugin, PLUGIN_NAME } from "./plugin.ts";

/** Poll period of a running job. */
export const POLL_MS = 1000;

/** Most output text a wake message carries. */
export const WAKE_TAIL_BYTES = 2000;

export type WatchInput = {
	jobId: string;
	pid: number;
	logPath: string;
	exitPath: string;
	bootId?: string;
	startTicks?: string;
};
export type WatchState = { phase: "wait" | "gone" };

function durationText(ms: number): string {
	const seconds = Math.max(0, ms) / 1000;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}m ${Math.round(seconds % 60)}s`;
}

/** The steer message a finished job sends: exit state, duration, command and the output tail. */
export function wakeText(job: BgJob, tail: string): string {
	const state = job.status === "killed" ? "was killed" : `exited with code ${job.exitCode ?? "unknown"}`;
	const lines = [`Background task ${job.id} ${state} after ${durationText((job.endedAt ?? job.startedAt) - job.startedAt)}: ${job.command}`];
	const trimmed = tail.trim();
	if (trimmed !== "") lines.push("", trimmed);
	lines.push("", `Use bash_output with id ${job.id} for more output, or bash_tasks to list jobs.`);
	return lines.join("\n");
}

async function terminal(runtime: TaskRuntime<WatchInput, WatchState, null, object>, context: Context): Promise<void> {
	await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
}

/**
 * Records the exit and posts the wake. A waitFor call still watching the output holds the wake (`job.waiting`): the
 * watcher comes back in a second. A job a tool already reported, or a killed one, only records the exit. The submit
 * comes before the terminal commit, with a request id that admits it once, so a crash between them retries it.
 */
async function finish(
	runtime: TaskRuntime<WatchInput, WatchState, null, object>,
	context: Context,
	jobId: string,
	exitCode: number,
): Promise<void> {
	const current = await runtime.snapshot(BgDoc, runtime.conversationId, context);
	const job = current?.jobs.find((entry) => entry.id === jobId);
	if (job === undefined) {
		await terminal(runtime, context);
		return;
	}
	if (job.waiting === true) {
		// A waitFor call is watching: let it settle and report, then decide.
		await runtime.sleepUntil(runtime.now() + POLL_MS, { phase: "gone" }, context);
		return;
	}
	let updated: BgJob | undefined;
	await runtime.commit(async (tx) => {
		const doc = await tx.doc(BgDoc, runtime.conversationId);
		const found = doc.jobs.find((entry) => entry.id === jobId);
		if (found === undefined) return;
		if (found.status === "running") {
			found.status = "exited";
			found.exitCode = exitCode;
			found.endedAt = runtime.now();
		}
		updated = { ...found };
	}, context);
	if (updated !== undefined && updated.status !== "killed" && updated.reported !== true) {
		const conversation = await runtime.conversation(runtime.conversationId, context);
		if (conversation !== undefined) {
			const tail = readLog(updated.logPath, { latest: WAKE_TAIL_BYTES }).text;
			const author = { kind: "plugin" as const, plugin: PLUGIN_NAME, name: "background-bash" };
			await conversation.submit(
				{
					...inputDraft(author as never, wakeText(updated, tail), []),
					whenBusy: "steer" as const,
					requestId: `background-bash:${jobId}`,
				} as never,
				context,
			);
		}
	}
	await terminal(runtime, context);
}

/** The watcher task of one background job. */
export const BgWatchTask = defineTask<WatchInput, WatchState, null, object>({
	name: backgroundBashPlugin.id("watch"),
	version: 1,
	initial: () => ({ phase: "wait" }),
	phases: {
		wait: async (task, runtime, context) => {
			const { jobId, pid, exitPath, bootId, startTicks } = task.input;
			const code = readExitCode(exitPath);
			if (code !== undefined) {
				await finish(runtime, context, jobId, code);
				return;
			}
			if (!isSameProcess(pid, { bootId, startTicks })) {
				// The process is gone: a "gone" phase gives the wrapper's exit file a moment, then records the exit.
				await runtime.sleepUntil(runtime.now() + 300, { phase: "gone" }, context);
				return;
			}
			await runtime.sleepUntil(runtime.now() + POLL_MS, { phase: "wait" }, context);
		},
		gone: async (task, runtime, context) => {
			await finish(runtime, context, task.input.jobId, readExitCode(task.input.exitPath) ?? -1);
		},
	},
	abort: async (task, runtime, context) => {
		// An aborted watcher (harness closing, task aborted) stops the job's process group too.
		signalJob(task.input.pid, "SIGTERM");
		await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
	},
});
