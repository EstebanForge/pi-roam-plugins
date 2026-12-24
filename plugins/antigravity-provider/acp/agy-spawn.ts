import type { ChildProcess } from "node:child_process";

/** Detach on POSIX so agy has no controlling tty and group kills reach its children. */
export const agySpawnDetached = process.platform !== "win32";

export function killAgyTree(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void {
	try {
		if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
		else child.kill(signal);
	} catch {
		// Already gone during cleanup.
	}
}
