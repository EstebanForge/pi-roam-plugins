// The small slice of a Pi extension's `pi.exec` the rtk helpers need, over node:child_process.

import { execFile } from "node:child_process";

export interface ExecResult {
	code: number;
	stdout: string;
	stderr: string;
}

/** Run `command` with `args` and a timeout; a failure to spawn or a timeout is an exit code, never a throw. */
export function execCommand(command: string, args: string[], options: { timeout?: number; cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<ExecResult> {
	const timeout = options.timeout ?? 3000;
	return new Promise((resolve) => {
		try {
			execFile(
				command,
				args,
				{ timeout, cwd: options.cwd, env: options.env ?? process.env, maxBuffer: 8 * 1024 * 1024, shell: false },
				(error, stdout, stderr) => {
					if (error === null) {
						resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
						return;
					}
					const code = typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code as number) : 1;
					resolve({ code, stdout: String(stdout), stderr: String(stderr) || error.message });
				},
			);
		} catch (error) {
			resolve({ code: -1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
		}
	});
}
