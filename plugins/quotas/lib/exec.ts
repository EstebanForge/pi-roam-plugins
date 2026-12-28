// Runs a CLI to read a provider's local credentials or quota report, with a hard timeout and the child's stdout,
// stderr and exit code kept on the error for honest messages.

import { execFile } from "node:child_process";

export interface ExecResult {
	readonly stdout: string;
	readonly stderr: string;
}

export interface ExecFailure extends Error {
	readonly code?: string | number;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
	readonly missing: boolean;
}

export function execText(
	file: string,
	args: readonly string[],
	options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<ExecResult> {
	return new Promise<ExecResult>((resolve, reject) => {
		execFile(
			file,
			[...args],
			{
				encoding: "utf8",
				timeout: options.timeoutMs ?? 15_000,
				env: options.env ?? process.env,
				maxBuffer: 4 << 20,
			},
			(error, stdout, stderr) => {
				if (error === null) {
					resolve({ stdout, stderr });
					return;
				}
				const failure = new Error(error.message) as ExecFailure & { code?: string | number };
				const code = (error as { code?: string | number }).code;
				Object.defineProperty(failure, "code", { value: code, enumerable: true });
				Object.defineProperty(failure, "stdout", { value: stdout, enumerable: true });
				Object.defineProperty(failure, "stderr", { value: stderr, enumerable: true });
				Object.defineProperty(failure, "timedOut", {
					value: (error as { killed?: boolean }).killed === true || code === "ETIMEDOUT",
					enumerable: true,
				});
				Object.defineProperty(failure, "missing", { value: code === "ENOENT", enumerable: true });
				reject(failure);
			},
		);
	});
}
