// The CodeGraph engine ported from @estebanforge/pi-codegraph-enhanced: the index gate (probe, init, status, sync,
// rebuild, busy), the per-call `codegraph serve --mcp` JSON-RPC session, project path resolution, path normalization
// for codegraph_files and stderr sanitizing.

import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stat } from "node:fs/promises";

export const MAX_DIAGNOSTIC_LENGTH = 1000;
export const SESSION_TIMEOUT_MS = 20_000;
export const STARTUP_TIMEOUT_MS = 5 * 60_000;
export const VERSION_PROBE_TIMEOUT_MS = 10_000;
const CODEGRAPH_DIR = ".codegraph";
const LOCK_FAILURE_MARKER = "could not acquire file lock";
const EMPTY_FILES_MARKER = "No files found matching the criteria.";

export type CodeGraphRunResult = { stdout: string; stderr: string; code: number; timedOut: boolean };
export type CodeGraphRunner = (args: string[], cwd: string, signal: AbortSignal) => Promise<CodeGraphRunResult>;

export type CodeGraphStartupAction =
	| { action: "initialized"; projectPath: string }
	| { action: "rebuilt"; projectPath: string }
	| { action: "synced"; projectPath: string }
	| { action: "skipped"; projectPath: string }
	| { action: "unavailable"; projectPath: string }
	| { action: "busy"; projectPath: string };

export type CodeGraphIndexAction = CodeGraphStartupAction & { source: "startup" | "manual" };

/** The most recent index action per project (startup gate or manual reindex), for codegraph_status. */
const lastActions = new Map<string, CodeGraphIndexAction>();

export function setLastIndexAction(action: CodeGraphIndexAction | undefined): void {
	if (action === undefined) return;
	lastActions.set(action.projectPath, action);
}

/** The last index action recorded for `projectPath`, if any. */
export function lastIndexActionFor(projectPath: string): CodeGraphIndexAction | undefined {
	return lastActions.get(projectPath);
}

function spawnCodeGraph(args: string[], cwd: string, stdio: ("pipe" | "ignore")[] = ["pipe", "pipe", "pipe"]): ChildProcess {
	return spawn("codegraph", args, { cwd, env: process.env, stdio });
}

/** Runs `codegraph <args>` in `cwd`; resolves (never rejects) on error or timeout. */
export const defaultCodeGraphRunner: CodeGraphRunner = (args, cwd, signal) =>
	new Promise((resolve) => {
		const captureStdout = args.includes("--json");
		const stdio: ("pipe" | "ignore")[] = ["ignore", captureStdout ? "pipe" : "ignore", "pipe"];
		const child = spawnCodeGraph(args, cwd, stdio);
		let stdout = "";
		let stderr = "";
		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr?.on("data", (chunk: string) => {
			stderr += chunk;
		});
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const finish = (code: number, timedOut: boolean): void => {
			if (killTimer !== undefined) clearTimeout(killTimer);
			resolve({ stdout, stderr, code: timedOut ? -1 : code, timedOut });
		};
		const onAbort = (): void => {
			if (!child.killed) child.kill();
			// A child that ignores SIGTERM must not leave the gate (and its in-flight entry) hanging.
			killTimer = setTimeout(() => {
				if (child.exitCode === null) child.kill("SIGKILL");
			}, 2000);
		};
		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });
		child.on("error", (err) => {
			signal.removeEventListener("abort", onAbort);
			finish(-1, signal.aborted);
			if (stderr === "") stderr = String(err);
		});
		// "close" (not "exit"): stdout has drained by then, so status --json is never parsed half-read.
		child.on("close", (code) => {
			signal.removeEventListener("abort", onAbort);
			finish(code ?? -1, signal.aborted);
		});
	});

type CodeGraphStatus = { initialized?: boolean; pendingChanges?: { added?: number; modified?: number; removed?: number } };

function parseStatusJson(stdout: string): CodeGraphStatus | undefined {
	try {
		return JSON.parse(stdout) as CodeGraphStatus;
	} catch {
		return undefined;
	}
}

function pendingChangesTotal(status: CodeGraphStatus | undefined): number {
	const pending = status?.pendingChanges;
	if (!pending) return 0;
	return (pending.added ?? 0) + (pending.modified ?? 0) + (pending.removed ?? 0);
}

function looksLikeLockFailure(result: CodeGraphRunResult): boolean {
	return result.code !== 0 && result.stderr.toLowerCase().includes(LOCK_FAILURE_MARKER);
}

async function runWithTimeout(runner: CodeGraphRunner, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<CodeGraphRunResult> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const onAbort = () => controller.abort();
	if (signal !== undefined) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener("abort", onAbort, { once: true });
	}
	try {
		return await runner(args, cwd, controller.signal);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
}

async function indexDirExists(projectPath: string): Promise<boolean> {
	try {
		return (await stat(path.join(projectPath, CODEGRAPH_DIR))).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Keeps the CodeGraph index of `projectPath` fresh: unavailable when the CLI is missing, init when missing, rebuild
 * when status cannot read the index, sync on drift, skip when clean or when another process holds the lock. A missing
 * index is created only when `autoIndex` is on.
 */
export async function ensureCodeGraphIndex(
	projectPath: string,
	options: { autoIndex: boolean; runner?: CodeGraphRunner } = { autoIndex: false },
): Promise<CodeGraphStartupAction> {
	const runner = options.runner ?? defaultCodeGraphRunner;
	const probe = await runWithTimeout(runner, ["--version"], projectPath, VERSION_PROBE_TIMEOUT_MS);
	if (probe.code !== 0) return { action: "unavailable", projectPath };
	const dirExists = await indexDirExists(projectPath);
	if (!dirExists) {
		if (!options.autoIndex) return { action: "skipped", projectPath };
		const initResult = await runWithTimeout(runner, ["init", "-i"], projectPath, STARTUP_TIMEOUT_MS);
		if (looksLikeLockFailure(initResult)) return { action: "busy", projectPath };
		return { action: initResult.code === 0 ? "initialized" : "unavailable", projectPath };
	}
	const statusResult = await runWithTimeout(runner, ["status", "--json"], projectPath, STARTUP_TIMEOUT_MS);
	if (statusResult.timedOut || looksLikeLockFailure(statusResult)) return { action: "busy", projectPath };
	const status = parseStatusJson(statusResult.stdout);
	const statusFailed = statusResult.code !== 0 || status === undefined || status.initialized === false;
	if (statusFailed) {
		const rebuild = await runWithTimeout(runner, ["index", "-f", "-q"], projectPath, STARTUP_TIMEOUT_MS);
		if (rebuild.timedOut || looksLikeLockFailure(rebuild)) return { action: "busy", projectPath };
		return { action: rebuild.code === 0 ? "rebuilt" : "unavailable", projectPath };
	}
	if (pendingChangesTotal(status) > 0) {
		const sync = await runWithTimeout(runner, ["sync", "-q"], projectPath, STARTUP_TIMEOUT_MS);
		if (sync.timedOut || looksLikeLockFailure(sync)) return { action: "busy", projectPath };
		return { action: sync.code === 0 ? "synced" : "unavailable", projectPath };
	}
	return { action: "skipped", projectPath };
}

const projectLocks = new Map<string, Promise<unknown>>();

/** Serializes index work per project: the startup gate and a manual reindex never run writers side by side. */
function withProjectLock<T>(projectPath: string, fn: () => Promise<T>): Promise<T> {
	const previous = projectLocks.get(projectPath) ?? Promise.resolve();
	const run = previous.catch(() => {}).then(fn);
	const tail = run.catch(() => {});
	projectLocks.set(projectPath, tail);
	void tail.finally(() => {
		if (projectLocks.get(projectPath) === tail) projectLocks.delete(projectPath);
	});
	return run;
}

const inFlight = new Map<string, Promise<CodeGraphStartupAction>>();

/** `ensureCodeGraphIndex` deduplicated per project and autoIndex while a run is under way; runs under the project lock. */
export function ensureCodeGraphIndexOnce(projectPath: string, options: { autoIndex: boolean; runner?: CodeGraphRunner } = { autoIndex: false }): Promise<CodeGraphStartupAction> {
	const key = `${projectPath}:${options.autoIndex ? "1" : "0"}`;
	const existing = inFlight.get(key);
	if (existing !== undefined) return existing;
	const run = withProjectLock(projectPath, () => ensureCodeGraphIndex(projectPath, options)).finally(() => {
		if (inFlight.get(key) === run) inFlight.delete(key);
	});
	inFlight.set(key, run);
	return run;
}

/** Whether `projectPath` already has a `.codegraph` directory. */
export async function hasIndex(projectPath: string): Promise<boolean> {
	return await indexDirExists(projectPath);
}

/** Manual reindex: `init` runs the full gate (create when missing, sync/rebuild when present); `sync` refreshes an existing index only and refuses a corrupt one (pointing at init). Runs under the project lock. */
export async function reindex(
	projectPath: string,
	action: "init" | "sync",
	runner: CodeGraphRunner = defaultCodeGraphRunner,
	signal?: AbortSignal,
): Promise<CodeGraphRunResult & { action: CodeGraphStartupAction["action"] }> {
	return await withProjectLock(projectPath, async () => {
		const probe = await runWithTimeout(runner, ["--version"], projectPath, VERSION_PROBE_TIMEOUT_MS, signal);
		if (probe.code !== 0) return { ...probe, action: "unavailable" as const };
		if (action === "sync") {
			if (!(await indexDirExists(projectPath))) {
				return { stdout: "", stderr: "no .codegraph index in this folder; run codegraph_reindex with action \"init\" first", code: 1, timedOut: false, action: "skipped" as const };
			}
			const statusResult = await runWithTimeout(runner, ["status", "--json"], projectPath, STARTUP_TIMEOUT_MS, signal);
			if (statusResult.timedOut || looksLikeLockFailure(statusResult)) return { ...statusResult, action: "busy" as const };
			const status = parseStatusJson(statusResult.stdout);
			if (statusResult.code !== 0 || status === undefined || status.initialized === false) {
				return { ...statusResult, code: 1, stderr: "the .codegraph index cannot be read; run codegraph_reindex with action \"init\" to rebuild it", action: "unavailable" as const };
			}
			const result = await runWithTimeout(runner, ["sync", "-q"], projectPath, STARTUP_TIMEOUT_MS, signal);
			if (result.timedOut || looksLikeLockFailure(result)) return { ...result, action: "busy" as const };
			return { ...result, action: result.code === 0 ? ("synced" as const) : ("unavailable" as const) };
		}
		const gate = await ensureCodeGraphIndex(projectPath, { autoIndex: true, runner });
		const ok = gate.action === "initialized" || gate.action === "rebuilt" || gate.action === "synced" || gate.action === "skipped";
		return { stdout: "", stderr: "", code: ok ? 0 : 1, timedOut: false, action: gate.action };
	});
}

/** Resolves a project folder: absolute, existing and a directory. */
export async function resolveProjectCwd(projectPath: string): Promise<string> {
	if (!path.isAbsolute(projectPath)) throw new Error("CodeGraph projectPath must be an absolute path.");
	let info;
	try {
		info = await stat(projectPath);
	} catch {
		throw new Error("CodeGraph projectPath does not exist or is not accessible.");
	}
	if (!info.isDirectory()) throw new Error("CodeGraph projectPath must point to a directory.");
	return projectPath;
}

/** A `codegraph_files` path as the MCP tool takes it: `~/` expanded, inside the project made project-relative. */
export function normalizeFilesPath(inputPath?: string, projectCwd?: string): string | undefined {
	if (typeof inputPath !== "string" || inputPath.trim() === "") return undefined;
	const trimmed = inputPath.trim();
	let expanded = trimmed;
	if (expanded === "~" || expanded.startsWith("~/") || expanded.startsWith("~\\")) expanded = path.join(homedir(), expanded.slice(1));
	if (projectCwd && path.isAbsolute(expanded)) {
		const relative = path.relative(projectCwd, expanded);
		if (relative === "") return undefined;
		if (!relative.startsWith("..") && !path.isAbsolute(relative)) return relative.split(path.sep).join("/");
	}
	return trimmed.split(path.sep).join("/");
}

export function annotateFilesResult(resultText: string, originalPath?: string): string {
	if (!originalPath || !resultText.includes(EMPTY_FILES_MARKER)) return resultText;
	return `${resultText}\n\nHint: codegraph_files interprets "path" as a root-relative POSIX prefix (e.g. "src/components"). The filter "${originalPath}" did not match any indexed path.`;
}

/** Strips ANSI codes, redacts token-like text and caps a diagnostic. */
export function sanitizeDiagnostic(value: string): string {
	const withoutAnsi = value.replace(/\u001b\[[0-9;]*m/g, "");
	const redacted = withoutAnsi
		.replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|APIKEY|AUTH)[A-Z0-9_]*=)\S+/gi, "$1[redacted]")
		.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
		.replace(/--(?:token|secret|password|api-key|apikey|otp)(?:=|\s+)\S+/gi, "--[redacted]");
	return redacted.length > MAX_DIAGNOSTIC_LENGTH ? `${redacted.slice(0, MAX_DIAGNOSTIC_LENGTH)}...` : redacted;
}

// --- MCP session ---

type JsonRpcRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type Pending = Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>;

function rejectAll(pending: Pending, error: Error): void {
	for (const entry of pending.values()) entry.reject(error);
	pending.clear();
}

/** One `codegraph serve --mcp` session: initialize, run `fn`, kill the child. Bounded by `SESSION_TIMEOUT_MS`. */
export async function withCodeGraphMcp<T>(projectPath: string, signal: AbortSignal | undefined, fn: (request: JsonRpcRequest) => Promise<T>): Promise<T> {
	const cwd = await resolveProjectCwd(projectPath);
	const child = spawnCodeGraph(["serve", "--mcp", "--path", cwd], cwd, ["pipe", "pipe", "pipe"]) as ChildProcessWithoutNullStreams;
	const pending: Pending = new Map();
	const stderr = { value: "" };
	let nextId = 1;
	const request: JsonRpcRequest = (method, params) => {
		if (closed) return Promise.reject(new Error("CodeGraph MCP session is closed."));
		const id = nextId++;
		const promise = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		return promise;
	};
	const notify = (method: string, params: Record<string, unknown>): void => {
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
	};
	let buffer = "";
	let closed = false;
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		let newline: number;
		while ((newline = buffer.indexOf("\n")) !== -1) {
			const line = buffer.slice(0, newline).trim();
			buffer = buffer.slice(newline + 1);
			if (line === "") continue;
			let message: { id?: unknown; result?: unknown; error?: { message?: string } };
			try {
				message = JSON.parse(line) as typeof message;
			} catch {
				continue;
			}
			if (message.id === undefined || !pending.has(message.id as number)) continue;
			const entry = pending.get(message.id as number);
			if (entry === undefined) continue;
			pending.delete(message.id as number);
			if (message.error) entry.reject(new Error(message.error.message || JSON.stringify(message.error)));
			else entry.resolve(message.result);
		}
	});
	child.stderr.on("data", (chunk: string) => {
		stderr.value += chunk;
	});
	// A write after the child exited raises EPIPE on stdin: without a listener it would crash the worker.
	child.stdin.on("error", (err) => {
		closed = true;
		rejectAll(pending, err);
	});
	child.on("error", (err) => {
		closed = true;
		rejectAll(pending, err);
	});
	child.on("close", (code) => {
		closed = true;
		if (pending.size === 0) return;
		const diagnostic = sanitizeDiagnostic(stderr.value.trim());
		rejectAll(pending, new Error(diagnostic || `CodeGraph MCP process exited with code ${code}`));
	});
	const cleanup = () => {
		closed = true;
		rejectAll(pending, new Error("CodeGraph MCP process closed before responding."));
		if (!child.killed) child.kill();
	};
	const onAbort = () => cleanup();
	if (signal?.aborted) {
		cleanup();
		throw new Error("CodeGraph request aborted.");
	}
	signal?.addEventListener("abort", onAbort, { once: true });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			if (!child.killed) child.kill();
			reject(new Error(`CodeGraph MCP session timed out after ${SESSION_TIMEOUT_MS}ms. Try running "codegraph unlock" in the project directory, then retry.`));
		}, SESSION_TIMEOUT_MS);
	});
	const session = (async () => {
		const rootUri = pathToFileURL(cwd).href;
		await request("initialize", {
			protocolVersion: "2024-11-05",
			rootUri,
			workspaceFolders: [{ uri: rootUri, name: cwd.split(/[\\/]/).pop() || cwd }],
			capabilities: {},
			clientInfo: { name: "pi-roam-codegraph", version: "0.1.0" },
		});
		notify("initialized", {});
		return await fn(request);
	})();
	session.catch(() => {});
	timeout.catch(() => {});
	try {
		return await Promise.race([session, timeout]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
		cleanup();
	}
}

export type CodeGraphToolName =
	| "codegraph_search"
	| "codegraph_callers"
	| "codegraph_callees"
	| "codegraph_impact"
	| "codegraph_explore"
	| "codegraph_node"
	| "codegraph_status"
	| "codegraph_files";

export const CODEGRAPH_TOOL_NAMES: readonly CodeGraphToolName[] = [
	"codegraph_search",
	"codegraph_callers",
	"codegraph_callees",
	"codegraph_impact",
	"codegraph_explore",
	"codegraph_node",
	"codegraph_status",
	"codegraph_files",
];

/** Calls one CodeGraph MCP tool for project `projectPath` and returns its text. */
export async function callCodeGraphTool(name: CodeGraphToolName, projectPath: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
	const args: Record<string, unknown> = { ...params, projectPath };
	let originalFilesPath: string | undefined;
	if (name === "codegraph_files") {
		const projectCwd = await resolveProjectCwd(projectPath);
		originalFilesPath = typeof params.path === "string" ? params.path : undefined;
		const normalized = normalizeFilesPath(originalFilesPath, projectCwd);
		if (normalized === undefined) delete args.path;
		else args.path = normalized;
	}
	const result = (await withCodeGraphMcp(projectPath, signal, (request) => request("tools/call", { name, arguments: args }))) as {
		content?: Array<{ type?: string; text?: string }>;
		isError?: boolean;
	} | null;
	const text = (result?.content ?? [])
		.filter((part) => part?.type === "text" && typeof part.text === "string")
		.map((part) => part.text as string)
		.join("\n");
	if (result?.isError) throw new Error(text || "CodeGraph tool failed.");
	const finalText = text || JSON.stringify(result);
	return name === "codegraph_files" ? annotateFilesResult(finalText, originalFilesPath) : finalText;
}

export { existsSync };
