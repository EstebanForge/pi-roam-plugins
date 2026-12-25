// The conversation's background jobs, one Durable conversation document: a per-conversation directory token (the
// conversation id alone is the same in every worker), each job's id, command, working folder, pid (its process group
// leader), process identity (boot id and start ticks, to tell a reused pid from the job), log and exit-code file paths,
// start and end times, status, exit code and delivery flags.

import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { backgroundBashPlugin } from "./plugin.ts";

export type BgStatus = "running" | "exited" | "killed";

export type BgJob = {
	id: string;
	command: string;
	cwd: string;
	pid: number;
	bootId?: string;
	startTicks?: string;
	logPath: string;
	exitPath: string;
	startedAt: number;
	status: BgStatus;
	exitCode?: number;
	endedAt?: number;
	/** Set while a waitFor call is watching the output: the watcher holds its wake until the call settles. */
	waiting?: boolean;
	/** Set when a tool already reported the exit to the model (waitFor exit, bash_wait): no wake is posted. */
	reported?: boolean;
};

export type BgState = { jobs: BgJob[]; nextId: number; dir?: string };

export const BgDoc = defineDoc<BgState>({
	kind: backgroundBashPlugin.id("jobs"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ jobs: [], nextId: 1 }),
	checkpointWhen: () => true,
});
