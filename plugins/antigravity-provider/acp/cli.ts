import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { killProcessTree, spawnDetached } from "@estebanforge/pi-roam-acp-core/process-tree";
import { redactText } from "@estebanforge/pi-roam-acp-core/redact";
import { type DiscoveredAgyModel, parseAgyModels } from "./models.ts";

const OUTPUT_CAP_BYTES = 1024 * 1024;
const VERSION_TIMEOUT_MS = 8_000;
const MODELS_TIMEOUT_MS = 20_000;

export interface CaptureResult {
	code: number | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

export interface AgyStatusResult {
	state: "ready" | "missing" | "loggedOut" | "unknown";
	version: string;
	command: string;
	detail: string;
}

export interface ResolvedBinary {
	command?: string;
	error?: string;
}

function isExecutable(file: string): boolean {
	try {
		fs.accessSync(file, fs.constants.X_OK);
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

export function resolveAgyBinaryWithReason(env: Record<string, string> = {}): ResolvedBinary {
	const explicit = env.AGY_BIN ?? process.env.AGY_BIN;
	if (explicit !== undefined && explicit !== "") {
		if (!path.isAbsolute(explicit)) {
			return { error: `AGY_BIN must be an absolute path: ${explicit}` };
		}
		if (!isExecutable(explicit)) {
			return { error: `AGY_BIN is not an executable file: ${explicit}` };
		}
		return { command: explicit };
	}
	const rawPath = env.PATH ?? process.env.PATH ?? "";
	const names = process.platform === "win32" ? ["agy.exe", "agy.cmd", "agy.bat", "agy"] : ["agy"];
	for (const dir of rawPath.split(path.delimiter)) {
		if (!dir) continue;
		for (const name of names) {
			const candidate = path.join(dir, name);
			if (isExecutable(candidate)) return { command: candidate };
		}
	}
	return { error: "agy not found on PATH" };
}

export function resolveAgyBinary(env: Record<string, string> = {}): string | undefined {
	return resolveAgyBinaryWithReason(env).command;
}

/** The env for an agy child: the inherited environment plus `extra`, without the SSH session variables. agy treats an
 * SSH session as headless and switches to empty file-based token storage, ignoring the desktop keyring login. */
export function agyEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
	delete env.SSH_CONNECTION;
	delete env.SSH_CLIENT;
	delete env.SSH_TTY;
	return env;
}

export function captureAgy(
	binary: string,
	args: string[],
	opts: { env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<CaptureResult> {
	const timeoutMs = opts.timeoutMs ?? MODELS_TIMEOUT_MS;
	return new Promise((resolve, reject) => {
		const child = spawn(binary, args, {
			stdio: ["ignore", "pipe", "pipe"],
			env: agyEnv(opts.env),
			detached: spawnDetached,
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		let timedOut = false;

		const timer = setTimeout(() => {
			timedOut = true;
			killProcessTree(child, "SIGKILL");
		}, timeoutMs);

		const append = (current: string, chunk: Buffer) =>
			current.length >= OUTPUT_CAP_BYTES ? current : (current + chunk.toString("utf8")).slice(0, OUTPUT_CAP_BYTES);

		child.stdout?.on("data", (chunk: Buffer) => {
			stdout = append(stdout, chunk);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr = append(stderr, chunk);
		});
		child.on("error", (err) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			reject(err);
		});
		child.on("close", (code) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ code, stdout, stderr, timedOut });
		});
	});
}

function looksLoggedOut(text: string): boolean {
	return /not\s+(?:signed|logged)\s+in|please\s+(?:log|sign)\s+in|auth(?:entication)?\s+required|run\s+`?agy`?\s+to\s+sign\s+in/i.test(
		text,
	);
}

export async function getAgyStatus(env: Record<string, string> = {}): Promise<AgyStatusResult> {
	const resolved = resolveAgyBinaryWithReason(env);
	if (!resolved.command) {
		const detail = resolved.error ?? "agy not found on PATH";
		const isExplicitError = detail.startsWith("AGY_BIN");
		return { state: isExplicitError ? "unknown" : "missing", version: "", command: "", detail };
	}
	const binary = resolved.command;
	try {
		const versionRun = await captureAgy(binary, ["--version"], { env, timeoutMs: VERSION_TIMEOUT_MS });
		const version = versionRun.stdout.trim().split(/\r?\n/)[0]?.trim() ?? "";
		if (versionRun.timedOut) {
			return { state: "unknown", version: "", command: binary, detail: "agy --version timed out" };
		}
		if (versionRun.code !== 0) {
			const combined = `${versionRun.stderr}\n${versionRun.stdout}`;
			if (looksLoggedOut(combined)) {
				return { state: "loggedOut", version, command: binary, detail: "not signed in" };
			}
			return { state: "unknown", version, command: binary, detail: redactText(combined).slice(0, 200) };
		}
		return { state: "ready", version, command: binary, detail: "" };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return { state: "unknown", version: "", command: binary, detail: redactText(message).slice(0, 200) };
	}
}

export async function discoverAgyModels(
	binary: string,
	env: Record<string, string> = {},
): Promise<{ state: "ready" | "loggedOut" | "unknown"; models: DiscoveredAgyModel[]; detail: string }> {
	const run = await captureAgy(binary, ["models"], { env, timeoutMs: MODELS_TIMEOUT_MS });
	const combined = `${run.stderr}\n${run.stdout}`;
	if (run.timedOut) {
		return { state: "unknown", models: [], detail: "agy models timed out" };
	}
	if (looksLoggedOut(combined)) {
		return { state: "loggedOut", models: [], detail: "not signed in" };
	}
	if (run.code !== 0) {
		return { state: "unknown", models: [], detail: redactText(combined).slice(0, 200) };
	}
	return { state: "ready", models: parseAgyModels(run.stdout), detail: "" };
}
